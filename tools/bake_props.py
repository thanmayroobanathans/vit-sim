#!/usr/bin/env python3
"""Bake street furniture for the campus: data/<name>-props.json, read by src/props.js.

  python3 tools/bake_props.py [--name vit]

Inputs (no network): data/raw/<name>.osm.json (the cached download of tools/fetch_campus.py), data/<name>.json (for
its bbox, buildings and campus outline) and data/<name>-names.json (official names). Positions use fetch_campus.py's
own projection (Proj around the bbox centre: local metres, +x east, +z south), imported, not copied.

Two sources, kept apart in the output (`counts`):
  osm       real mapped nodes: highway=street_lamp, amenity=bench / waste_basket / bicycle_parking / drinking_water,
            barrier=bollard, tourism=information.
  inferred  NOT mapped: OSM has (almost) no street furniture here, so lamps go along roads every ROAD_STEP m on
            alternating sides, short garden lamps along footways every PATH_STEP m, and every BENCH_EVERY-th garden
            lamp gets a bench and a bin on the other side of the path. Signs stand at each named building's side
            nearest a path (its OSM entrance=main if mapped).
Nothing is placed outside the campus outline or inside a building footprint. No buildings are made up.
Output rows: props.<kind> = flat [x, z, yaw, ...]; yaw turns the model's +z (its front) to face (sin yaw, cos yaw).
"""
import argparse, json, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_campus import Proj, ROAD_W  # noqa: E402  (the same projection and road widths the main bake uses)

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
ROAD_STEP, PATH_STEP, BENCH_EVERY, MIN_GAP = 28.0, 18.0, 4, 9.0
ROADS = {'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'living_street'}
PATHS = {'footway', 'pedestrian', 'path', 'cycleway'}
NO_LAMP_SERVICE = {'parking_aisle', 'driveway', 'drive-through'}
REAL = {('highway', 'street_lamp'): 'lamp', ('amenity', 'bench'): 'bench', ('amenity', 'waste_basket'): 'bin',
        ('amenity', 'bicycle_parking'): 'rack', ('barrier', 'bollard'): 'bollard',
        ('amenity', 'drinking_water'): 'water', ('tourism', 'information'): 'info'}
NO_SIGN = ('highway=', 'entrance=', 'barrier=', 'amenity=atm', 'amenity=vending_machine', 'shop=', 'amenity=fast_food',
           'amenity=cafe', 'amenity=bank', 'amenity=pharmacy')


def inside(rings, x, z):
    c = False
    for r in rings:
        for i in range(len(r)):
            (xi, zi), (xj, zj) = r[i], r[i - 1]
            if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi: c = not c
    return c


def pairs(flat):
    return [(flat[i], flat[i + 1]) for i in range(0, len(flat), 2)]


def walk(pts, step, offset=None):
    """Points every `step` m along a polyline, starting half a step in: [(x, z, dx, dz, k)] with the unit direction."""
    out, d, nxt, k = [], 0.0, step / 2 if offset is None else offset, 0
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        L = math.hypot(bx - ax, bz - az)
        while L > 0 and nxt <= d + L:
            t = (nxt - d) / L
            out.append((ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / L, (bz - az) / L, k)); k += 1; nxt += step
        d += L
    return out


def nearest_on(px, pz, ax, az, bx, bz):
    dx, dz = bx - ax, bz - az
    t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz or 1)))
    return ax + dx * t, az + dz * t


def sample_ring(ring, step):
    """Points every ~step m around a closed ring."""
    out = []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        k = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) / step))
        out += [(a[0] + (b[0] - a[0]) * t / k, a[1] + (b[1] - a[1]) * t / k) for t in range(k)]
    return out


def yaw(dx, dz):
    return math.atan2(dx, dz)


class Spots:
    """Accepted props, with a coarse grid so 'nothing closer than gap' checks stay fast."""
    def __init__(self): self.cells = {}
    def near(self, x, z, gap):
        cx, cz = int(x // 10), int(z // 10)
        return any(math.hypot(x - a, z - b) < gap for i in (-1, 0, 1) for j in (-1, 0, 1) for a, b in self.cells.get((cx + i, cz + j), ()))
    def add(self, x, z): self.cells.setdefault((int(x // 10), int(z // 10)), []).append((x, z))


def bake(osm, base, names):
    s, w, n, e = base['bbox']
    proj = Proj((s + n) / 2, (w + e) / 2)
    campus = [pairs(r) for a in base['areas'] if a['k'] == 'campus' for r in a['rings']]
    footprints = [[pairs(r) for r in b['rings']] for b in base['buildings']]
    fp_box = [(min(p[0] for p in f[0]) - 2, max(p[0] for p in f[0]) + 2, min(p[1] for p in f[0]) - 2, max(p[1] for p in f[0]) + 2) for f in footprints]
    in_campus = lambda x, z: not campus or any(inside([r], x, z) for r in campus)
    def in_building(x, z, pad=0.0):
        for f, (x0, x1, z0, z1) in zip(footprints, fp_box):
            if x0 - pad <= x <= x1 + pad and z0 - pad <= z <= z1 + pad:
                if inside(f, x, z) or (pad and any(inside(f, x + dx, z + dz) for dx, dz in ((pad, 0), (-pad, 0), (0, pad), (0, -pad)))): return True
        return False
    ok = lambda x, z: in_campus(x, z) and not in_building(x, z, 1.0)

    nodes, ways = {}, []
    for el in osm['elements']:
        if el['type'] == 'node': nodes[el['id']] = el
        elif el['type'] == 'way' and 'highway' in el.get('tags', {}): ways.append(el)
    xy = lambda nd: proj(nd['lat'], nd['lon'])
    lines = []  # (pts, width, kind) for every lit way
    for wy in ways:
        t = wy['tags']; hw = t['highway']
        pts = [xy(nodes[i]) for i in wy.get('nodes', []) if i in nodes]
        if len(pts) < 2: continue
        if hw in ROADS and t.get('service') not in NO_LAMP_SERVICE: lines.append((pts, ROAD_W.get(hw, 5), 'road'))
        elif hw in PATHS: lines.append((pts, 3.0 if hw == 'pedestrian' else 2.0, 'path'))

    props = {k: [] for k in ('lamp', 'garden', 'bench', 'bin', 'rack', 'bollard', 'water', 'info')}
    counts = {k: {'osm': 0, 'inferred': 0} for k in props}
    taken = Spots()
    def put(kind, x, z, a, src):
        props[kind] += [round(x, 1), round(z, 1), round(a, 2)]; counts[kind][src] += 1; taken.add(x, z)

    def path_dir(x, z):  # direction of the nearest lit way, for orienting real nodes that carry none
        best, d = (0.0, 1.0), 1e9
        for pts, _, _ in lines:
            for (ax, az), (bx, bz) in zip(pts, pts[1:]):
                qx, qz = nearest_on(x, z, ax, az, bx, bz); dd = math.hypot(qx - x, qz - z)
                if dd < d: L = math.hypot(bx - ax, bz - az) or 1; best, d = ((bx - ax) / L, (bz - az) / L), dd
        return best

    # 1. real nodes
    for nd in nodes.values():
        t = nd.get('tags', {})
        kind = next((v for (k, val), v in REAL.items() if t.get(k) == val), None)
        if not kind: continue
        x, z = xy(nd)
        if not in_campus(x, z): continue
        dx, dz = path_dir(x, z)
        put(kind, x, z, yaw(dz, -dx), 'osm')  # front faces across the path

    # 2. inferred lamps: tall ones along roads (alternating sides), garden lamps along footways (one side)
    for pts, width, kind in sorted(lines, key=lambda l: l[2] != 'road'):  # roads first: they win at junctions
        step = ROAD_STEP if kind == 'road' else PATH_STEP
        for x, z, dx, dz, k in walk(pts, step):
            side = (1 if k % 2 else -1) if kind == 'road' else 1
            off = width / 2 + (1.2 if kind == 'road' else 0.7)
            nx, nz = -dz * side, dx * side  # the normal toward this lamp's side
            lx, lz = x + nx * off, z + nz * off
            if not ok(lx, lz) or taken.near(lx, lz, MIN_GAP): continue
            put('lamp' if kind == 'road' else 'garden', lx, lz, yaw(-nx, -nz), 'inferred')  # head leans over the way
            if kind == 'path' and counts['garden']['inferred'] % BENCH_EVERY == 2:  # a bench and a bin across the path, facing it
                bx, bz = x - nx * (off + 0.3), z - nz * (off + 0.3)
                cx, cz = bx + dx * 1.4, bz + dz * 1.4
                if ok(bx, bz) and ok(cx, cz) and not taken.near(bx, bz, 2.5):
                    put('bench', bx, bz, yaw(nx, nz), 'inferred'); put('bin', cx, cz, yaw(nx, nz), 'inferred')

    # 3. name signs at the entrance side of each named building / place
    official = names.get('names', {})
    blds = {b['id']: [pairs(r) for r in b['rings']] for b in base['buildings']}
    mains = [xy(nd) for nd in nodes.values() if nd.get('tags', {}).get('entrance') == 'main']
    segs = [((ax, az), (bx, bz), wd) for pts, wd, _ in lines for (ax, az), (bx, bz) in zip(pts, pts[1:])]
    signs = []
    for p in base['places']:
        o = official.get(p['id'], {})
        name = o.get('name') or p.get('name')
        if o.get('hide') or not name or (p['kind'].startswith(NO_SIGN) and p['id'] not in official): continue
        if p['id'] not in blds and p['id'] not in official: continue  # only buildings and the official list
        x0, z0 = p['x'], p['z']
        if not in_campus(x0, z0): continue
        # candidate anchors: the footprint ring sampled every 2 m (or the place point itself)
        ring = blds[p['id']][0] if p['id'] in blds else None
        cands = sample_ring(ring, 2.0) if ring else [(x0, z0)]
        door = next((m for m in mains if ring and any(math.hypot(m[0] - c[0], m[1] - c[1]) < 2 for c in cands)), None)
        tries = []  # each anchor with its nearest lit way; take the closest one that leaves room for a sign
        for cx, cz in ([door] if door else []) + cands:
            d, qx, qz = min(((math.hypot(qx - cx, qz - cz) - wd / 2, qx, qz) for a, b, wd in segs
                             for qx, qz in [nearest_on(cx, cz, *a, *b)]), default=(None, 0, 0))
            if d is not None: tries.append((-1e9 if (cx, cz) == door else d, cx, cz, qx, qz))
        spot = None
        for d, cx, cz, qx, qz in sorted(tries):
            L = math.hypot(qx - cx, qz - cz) or 1
            ux, uz = (qx - cx) / L, (qz - cz) / L
            go = max(1.0, min(3.0, d / 2)) if ring else min(2.0, max(0.0, d - 1.0))
            sx, sz = cx + ux * go, cz + uz * go
            if in_campus(sx, sz) and not in_building(sx, sz, 0.6) and not taken.near(sx, sz, 1.5): spot = (sx, sz, ux, uz); break
        if not spot: continue
        sx, sz, ux, uz = spot
        if any(q['name'] == name and math.hypot(q['x'] - sx, q['z'] - sz) < 60 for q in signs): continue
        signs.append({'x': round(sx, 1), 'z': round(sz, 1), 'r': round(yaw(ux, uz), 2), 'name': name, 'id': p['id']})
    return {'v': 1, 'note': 'Street furniture. counts.<kind>.inferred are NOT mapped in OSM: placed by tools/bake_props.py '
                            f'(lamps every {ROAD_STEP:g} m along roads, alternating sides; garden lamps every {PATH_STEP:g} m '
                            'along footways; benches and bins beside every 4th garden lamp).',
            'credits': ['© OpenStreetMap contributors (ODbL)'], 'counts': counts, 'props': props, 'signs': signs}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--name', default='vit')
    a = ap.parse_args()
    load = lambda p, d=None: json.load(open(p)) if os.path.exists(p) or d is None else d
    out = bake(load(os.path.join(DATA, 'raw', f'{a.name}.osm.json')), load(os.path.join(DATA, f'{a.name}.json')),
               load(os.path.join(DATA, f'{a.name}-names.json'), {}))
    path = os.path.join(DATA, f'{a.name}-props.json')
    with open(path, 'w') as f: json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
    print(f'wrote {os.path.relpath(path)}: ' + ', '.join(f'{k} {v["osm"]}+{v["inferred"]}' for k, v in out['counts'].items() if v['osm'] + v['inferred'])
          + f' (osm+inferred), {len(out["signs"])} signs, {os.path.getsize(path) // 1024} KB')


if __name__ == '__main__':
    main()

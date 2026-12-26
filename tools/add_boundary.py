"""Add the campus compound wall and its gates to a baked campus (data/<name>.json), from OpenStreetMap:

1. data['walls'] = [{id, k: 'wall'|'fence'|'retaining', h, p: [x, z, ...], inf?: 1}]
   Every barrier=wall / fence / retaining_wall / city_wall way OSM maps on or inside the campus, plus the campus
   outline (the outer ways of the amenity=university multipolygon). VIT's campus is walled all round, so an outline
   stretch OSM did not tag as a barrier becomes a wall marked inf 1 (inferred). Where a stretch runs through a building
   (the building itself is the boundary there) or leaves the baked world, it is cut.
2. data['gates'] = [{id, x, z, yaw, w, name, kind: 'main'|'vehicle'|'foot', wall, side, inf?: 1, locked?: 1}]
   OSM gate nodes and gate ways on a wall, and every road or path that crosses a wall where OSM maps no gate (a road
   through a compound wall is a gate: inf 1). Named from the node's name or ref ("Gate 6"), a named gate building
   next to it ("3A Gate"), the Main Gate, else "Gate near <nearest named place>". w is the opening (m); yaw is the
   three.js rotation.y that turns local +x along the wall, i.e. the wall runs along (cos yaw, -sin yaw) in (x, z);
   side is +1 if the campus lies on the (sin yaw, cos yaw) side of the gate line, -1 if on the other.
   kind 'main' is the Main Gate, whose pylons, leaves and booms src/landmarks/maingate.js already draws: the wall
   only leaves its opening (MAIN_SPAN) and stops at its end posts.
Idempotent: walls, gates and the credit are replaced. No other key is rewritten or reordered.

  python3 tools/add_boundary.py --name vit                    # fetches the OSM API (map call + the relation)
  python3 tools/add_boundary.py --name vit --osm map.xml --rel rel.xml   # from saved API answers
  python3 -m unittest tools/test_add_boundary.py
"""
import argparse, json, math, os, sys, time, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_campus as fc

CREDIT = 'Compound wall and gates: OpenStreetMap barriers and campus outline (unmapped stretches and road gates inferred)'
KIND = {'wall': 'wall', 'city_wall': 'wall', 'fence': 'fence', 'retaining_wall': 'retaining'}
HEIGHT = {'wall': 2.4, 'fence': 1.8, 'retaining': 1.2}  # photos of Tamil Nadu campus walls: ~2.2-2.5 m plastered brick
GATE_BARRIERS = ('gate', 'lift_gate', 'swing_gate', 'sliding_gate', 'entrance', 'kissing_gate', 'turnstile')
SNAP = 15.0        # a gate node this close to a wall is on it (OSM puts some on the road just inside)
CAMPUS_BUF = 40.0  # walls this far outside the campus outline still count (hostel compounds on the edge)
MAIN_SPAN = (606.0, 633.0)  # x of the Main Gate's end posts on its gate line (src/landmarks/maingate.js)
MAIN_NAMES = ('Main Gate UNI Entrance', 'Main Gate Fountain')
ROAD_KINDS = ('road', 'path', 'steps')


# ---- geometry (pure) -----------------------------------------------------------------------------------------------
def seg_hit(a, b, c, d):
    """Intersection of segments a-b and c-d: (t along a-b, u along c-d) or None."""
    rx, rz, sx, sz = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
    den = rx * sz - rz * sx
    if abs(den) < 1e-9: return None
    t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den
    u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den
    return (t, u) if 0 <= t <= 1 and 0 <= u <= 1 else None


def closest_on(p, pts):
    """(distance, segment index, point, along-distance from the start) of the nearest point of polyline pts to p."""
    best, acc = None, 0.0
    for i in range(len(pts) - 1):
        (ax, az), (bx, bz) = pts[i], pts[i + 1]
        ex, ez = bx - ax, bz - az; L2 = ex * ex + ez * ez or 1e-9; L = math.sqrt(L2)
        u = max(0.0, min(1.0, ((p[0] - ax) * ex + (p[1] - az) * ez) / L2))
        q = (ax + ex * u, az + ez * u); d = math.hypot(p[0] - q[0], p[1] - q[1])
        if best is None or d < best[0]: best = (d, i, q, acc + u * L)
        acc += L
    return best


def yaw_of(a, b):
    return math.atan2(-(b[1] - a[1]), b[0] - a[0])


def length(pts):
    return sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1))


def runs_outside(pts, inside, step=1.0, min_len=2.0):
    """Split a polyline into the runs whose points are not inside(x, z) (sampled every `step` m). Each run keeps the
    polyline's own corners and its two cut ends."""
    samples = []
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]; n = max(1, int(math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / step)))
        samples += [((a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n), k == 0) for k in range(n)]
    samples.append((tuple(pts[-1]), True))
    runs, cur = [], []
    for q, corner in samples:
        if inside(*q):
            if cur: runs.append(cur); cur = []
        else: cur.append((q, corner))
    if cur: runs.append(cur)
    res = []
    for r in runs:
        keep = [q for j, (q, c) in enumerate(r) if c or j == 0 or j == len(r) - 1]
        if len(keep) >= 2 and length(keep) >= min_len: res.append(keep)
    return res


class Grid:
    """Point-in-any-ring lookup over many rings (building footprints)."""
    def __init__(self, rings, cell=50.0):
        self.cell, self.cells = cell, {}
        for r in rings:
            xs, zs = [p[0] for p in r], [p[1] for p in r]
            for i in range(int(min(xs) // cell), int(max(xs) // cell) + 1):
                for j in range(int(min(zs) // cell), int(max(zs) // cell) + 1): self.cells.setdefault((i, j), []).append(r)
    def __call__(self, x, z):
        return any(point_in(r, x, z) for r in self.cells.get((int(x // self.cell), int(z // self.cell)), ()))


def point_in(r, x, z):
    c = False
    for i in range(len(r)):
        (ax, az), (bx, bz) = r[i], r[i - 1]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax: c = not c
    return c


def pairs(flat):
    return [(flat[i], flat[i + 1]) for i in range(0, len(flat), 2)]


# ---- OSM ------------------------------------------------------------------------------------------------------------
def parse(*xmls):
    nodes, ways, rels, seen = {}, {}, [], set()
    for x in xmls:
        for e in fc.osm_xml_to_elements(x)['elements']:
            if (e['type'], e['id']) in seen: continue
            seen.add((e['type'], e['id']))
            if e['type'] == 'node': nodes[e['id']] = e
            elif e['type'] == 'way': ways[e['id']] = e
            else: rels.append(e)
    return nodes, ways, rels


def campus_outline(ways, rels):
    """[(way id, tags)] of the campus outline: outer ways of amenity=university multipolygons, or closed university
    ways."""
    out = []
    for r in rels:
        if r.get('tags', {}).get('amenity') in ('university', 'college'):
            out += [(m['ref'], ways[m['ref']].get('tags', {})) for m in r['members'] if m['type'] == 'way' and m['role'] == 'outer' and m['ref'] in ways]
    for w in ways.values():
        if w.get('tags', {}).get('amenity') in ('university', 'college') and w['nodes'][0] == w['nodes'][-1]: out.append((w['id'], w['tags']))
    return out


def build_walls(nodes, ways, rels, proj, half_w, half_d, buildings):
    """data['walls'] rows (see the module doc) and the campus rings used to pick walls on or inside the campus."""
    P = lambda w: [proj(nodes[n]['lat'], nodes[n]['lon']) for n in w['nodes'] if n in nodes]
    outline = campus_outline(ways, rels)
    rings = []
    for ids in fc.stitch([ways[i]['nodes'] for i, _ in outline]):
        r = [proj(nodes[n]['lat'], nodes[n]['lon']) for n in ids if n in nodes]
        if len(r) >= 3: rings.append(r)
    def on_campus(pts):
        return any(any(point_in(r, x, z) for r in rings) or any(closest_on((x, z), r + r[:1])[0] < CAMPUS_BUF for r in rings) for x, z in pts[::max(1, len(pts) // 4)])
    in_bld = Grid(buildings)
    world = lambda x, z: abs(x) > half_w - 2 or abs(z) > half_d - 2
    blocked = lambda x, z: world(x, z) or in_bld(x, z)
    walls, done = [], set()
    for w in ways.values():
        b = w.get('tags', {}).get('barrier')
        if b not in KIND: continue
        pts = P(w)
        if len(pts) < 2 or (rings and not on_campus(pts)): continue
        k = KIND[b]; h = fc.num(w['tags'].get('height')) or HEIGHT[k]
        for n, run in enumerate(runs_outside(pts, world)):
            walls.append({'id': f'w{w["id"]}' + (f'.{n}' if n else ''), 'k': k, 'h': round(min(max(h, 0.8), 4.0), 1), 'p': fc.flat(run)})
        done.add(w['id'])
    for wid, tags in outline:
        if wid in done or tags.get('barrier') in KIND or wid not in ways: continue
        done.add(wid)
        for n, run in enumerate(runs_outside(P(ways[wid]), blocked)):
            walls.append({'id': f'o{wid}' + (f'.{n}' if n else ''), 'k': 'wall', 'h': HEIGHT['wall'], 'p': fc.flat(run), 'inf': 1})
    return walls, rings


def link_main_gate(walls, cands, places, in_bld, cut=45.0):
    """OSM puts the campus outline ~20 m outside the Main Gate's gate line (it runs south of the monolith). Re-route
    the nearest outline wall through the gate line instead: cut the stretch within `cut` m of the gate node and join
    the cut ends to the gate's end posts (MAIN_SPAN, on the node's z). Pieces inside a building (the gatehouse) are
    dropped: the building closes the line there. Returns the main gate candidate or None."""
    main_at = [(p['x'], p['z']) for p in places if p.get('name') in MAIN_NAMES]
    g = min((c for c in cands if any(math.hypot(c['x'] - mx, c['z'] - mz) < 45 for mx, mz in main_at)),
            key=lambda c: min(math.hypot(c['x'] - mx, c['z'] - mz) for mx, mz in main_at), default=None)
    if not g: return None
    best = min(((closest_on((g['x'], g['z']), pairs(w['p']))[0], i) for i, w in enumerate(walls) if w.get('inf')), default=None)
    if not best or best[0] > 60: return g
    w = walls.pop(best[1]); near = lambda x, z: math.hypot(x - g['x'], z - g['z']) < cut
    runs = runs_outside(pairs(w['p']), near)
    ends = sorted((q for r in runs for q in (r[0], r[-1]) if math.hypot(q[0] - g['x'], q[1] - g['z']) < cut + 1.5), key=lambda q: q[0])
    for n, r in enumerate(runs): walls.append({**w, 'id': w['id'] + (f'.m{n}' if n else ''), 'p': fc.flat(r)})
    if len(ends) >= 2:
        line = [ends[0], (MAIN_SPAN[0], g['z']), (MAIN_SPAN[1], g['z']), ends[-1]]
        for n, r in enumerate(runs_outside(line, in_bld, step=0.5, min_len=0.8)):
            walls.append({'id': 'main' + (f'.{n}' if n else ''), 'k': 'wall', 'h': HEIGHT['wall'], 'p': fc.flat(r), 'inf': 1})
    return g


def gate_candidates(nodes, ways, proj):
    """OSM gates: barrier gate nodes and entrance=main nodes ({x, z, tags, id}), and gate ways (with their length)."""
    out = []
    for n in nodes.values():
        t = n.get('tags', {})
        if t.get('barrier') in GATE_BARRIERS or (t.get('entrance') == 'main' and 'barrier' not in t and 'ref' not in t):
            x, z = proj(n['lat'], n['lon']); out.append({'id': f'n{n["id"]}', 'x': x, 'z': z, 'tags': t})
    for w in ways.values():
        t = w.get('tags', {})
        if t.get('barrier') in GATE_BARRIERS:
            p = [proj(nodes[i]['lat'], nodes[i]['lon']) for i in w['nodes'] if i in nodes]
            if len(p) >= 2:
                out.append({'id': f'w{w["id"]}', 'x': (p[0][0] + p[-1][0]) / 2, 'z': (p[0][1] + p[-1][1]) / 2, 'tags': t, 'span': length(p)})
    return out


def road_crossings(walls, paths):
    """(wall index, x, z, road width, road kind) wherever a road/path crosses a wall at more than 25 degrees."""
    out = []
    W = [pairs(w['p']) for w in walls]
    boxes = [(min(p[0] for p in w), min(p[1] for p in w), max(p[0] for p in w), max(p[1] for p in w)) for w in W]
    for path in paths:
        if path.get('k') not in ROAD_KINDS: continue
        q = pairs(path['p'])
        qb = (min(p[0] for p in q), min(p[1] for p in q), max(p[0] for p in q), max(p[1] for p in q))
        for wi, w in enumerate(W):
            b = boxes[wi]
            if qb[2] < b[0] or qb[0] > b[2] or qb[3] < b[1] or qb[1] > b[3]: continue
            for i in range(len(w) - 1):
                for j in range(len(q) - 1):
                    h = seg_hit(w[i], w[i + 1], q[j], q[j + 1])
                    if not h: continue
                    a1, a2 = yaw_of(w[i], w[i + 1]), yaw_of(q[j], q[j + 1])
                    ang = abs((a1 - a2 + math.pi) % (2 * math.pi) - math.pi); ang = min(ang, math.pi - ang)
                    if ang < math.radians(25): continue
                    x, z = w[i][0] + (w[i + 1][0] - w[i][0]) * h[0], w[i][1] + (w[i + 1][1] - w[i][1]) * h[0]
                    out.append((wi, x, z, path.get('w', 4.0), path['k']))
    return out


def gate_name(tags, x, z, places):
    if tags.get('name'): return tags['name']
    if tags.get('ref'): return f'Gate {tags["ref"]}'
    best = None
    for p in places:
        n = p.get('name') or ''
        if 'gate' in n.lower() and n not in MAIN_NAMES:
            d = math.hypot(p['x'] - x, p['z'] - z)
            if d < 30 and (best is None or d < best[0]): best = (d, n)
    return best[1] if best else None


def build_gates(walls, cands, paths, places, rings=()):
    W = [pairs(w['p']) for w in walls]
    def snap(x, z):
        best = None
        for wi, w in enumerate(W):
            c = closest_on((x, z), w)
            if c and (best is None or c[0] < best[0]): best = (c[0], wi, c[1], c[2])
        return best
    main_at = [(p['x'], p['z']) for p in places if p.get('name') in MAIN_NAMES]
    def widen(g, x, z, rw):
        """grow g along its wall to also span a road of width rw crossing at (x, z); re-centre it (at most 16 m)"""
        ux, uz = math.cos(g['yaw']), -math.sin(g['yaw'])
        t = (x - g['x']) * ux + (z - g['z']) * uz
        lo, hi = min(-g['w'] / 2, t - rw / 2 - 0.5), max(g['w'] / 2, t + rw / 2 + 0.5)
        if hi - lo > 16: return
        m = (lo + hi) / 2
        g.update(x=round(g['x'] + ux * m, 2), z=round(g['z'] + uz * m, 2), w=round(hi - lo, 1))
    gates = []
    for c in cands:
        s = snap(c['x'], c['z'])
        if not s or s[0] > SNAP: continue
        d, wi, si, q = s; t = c['tags']
        foot = t.get('motor_vehicle') == 'no' or t.get('access') in ('no',) and t.get('foot') == 'yes'
        is_main = any(math.hypot(mx - q[0], mz - q[1]) < 45 for mx, mz in main_at)
        w = c.get('span') or (1.8 if foot else 4.5)
        g = {'id': c['id'], 'x': round(q[0], 2), 'z': round(q[1], 2), 'yaw': round(yaw_of(W[wi][si], W[wi][si + 1]), 4),
             'w': round(w, 1), 'name': gate_name(t, q[0], q[1], places), 'kind': 'foot' if foot else 'vehicle', 'wall': walls[wi]['id']}
        if is_main:
            g.update(kind='main', name='Main Gate', x=round((MAIN_SPAN[0] + MAIN_SPAN[1]) / 2, 2), w=round(MAIN_SPAN[1] - MAIN_SPAN[0], 1))
        if t.get('locked') == 'yes': g['locked'] = 1
        gates.append(g)
    # roads through a wall with no mapped gate there: inferred gates (crossings close together form one gate)
    cross = sorted(road_crossings(walls, paths), key=lambda c: (c[0], c[1], c[2]))
    for wi, x, z, rw, rk in cross:
        g0 = next((g for g in gates if math.hypot(g['x'] - x, g['z'] - z) < g['w'] / 2 + rw / 2 + 4), None)
        if g0:
            if g0['kind'] != 'main' and not g0['id'].startswith('w'): widen(g0, x, z, rw)
            if rk == 'road' and g0['kind'] == 'foot': g0['kind'] = 'vehicle'
            continue
        c = closest_on((x, z), W[wi])
        gates.append({'id': f'r{len(gates)}', 'x': round(x, 2), 'z': round(z, 2), 'yaw': round(yaw_of(W[wi][c[1]], W[wi][c[1] + 1]), 4),
                      'w': round(rw + 1.0 if rk == 'road' else max(1.8, rw + 0.6), 1), 'name': gate_name({}, x, z, places),
                      'kind': 'vehicle' if rk == 'road' else 'foot', 'wall': walls[wi]['id'], 'inf': 1})
    named = [p for p in places if p.get('name') and 'gate' not in p['name'].lower()]
    for g in gates:
        if g['name']: continue
        n = min(named, key=lambda p: (p['x'] - g['x']) ** 2 + (p['z'] - g['z']) ** 2, default=None)
        g['name'] = f'Gate near {n["name"]}' if n else 'Gate'
    for i, g in enumerate(gates):
        if g['id'].startswith('r'): g['id'] = f'r{i}'
        # side: +1 if the campus is on the +normal side (sin yaw, cos yaw) of the gate line, else -1 (booths, booms
        # and sliding leaves go on the campus side)
        nx, nz = math.sin(g['yaw']), math.cos(g['yaw'])
        inner = lambda s: any(point_in(r, g['x'] + nx * 4 * s, g['z'] + nz * 4 * s) for r in rings)
        g['side'] = -1 if rings and inner(-1) and not inner(1) else 1
    return gates


def add_boundary(data, map_xml, rel_xml=b'<osm/>'):
    """Mutates data: sets data['walls'], data['gates'] and the credit. Returns (walls, gates)."""
    proj = fc.Proj(*data['center'])
    t = data['terrain']; half_w, half_d = t['dx'] * (t['nx'] - 1) / 2, t['dz'] * (t['nz'] - 1) / 2
    nodes, ways, rels = parse(map_xml, rel_xml)
    blds = [pairs(b['rings'][0]) for b in data.get('buildings', []) if b.get('rings')]
    walls, rings = build_walls(nodes, ways, rels, proj, half_w, half_d, blds)
    cands = gate_candidates(nodes, ways, proj)
    link_main_gate(walls, cands, data.get('places', []), Grid(blds))
    gates = build_gates(walls, cands, data.get('paths', []), data.get('places', []), rings)
    data['walls'], data['gates'] = walls, gates
    cr = data.setdefault('credits', [])
    if CREDIT not in cr: cr.append(CREDIT)
    return walls, gates


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': fc.UA})
    with urllib.request.urlopen(req, timeout=180) as r: return r.read()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--name', default='vit'); ap.add_argument('--osm'); ap.add_argument('--rel')
    a = ap.parse_args()
    path = os.path.join(fc.OUT, f'{a.name}.json')
    data = json.load(open(path))
    s, w, n, e = data['bbox']
    xml = open(a.osm, 'rb').read() if a.osm else fetch(f'{fc.OSMAPI}?bbox={w},{s},{e},{n}')
    rel = b'<osm/>'
    if a.rel: rel = open(a.rel, 'rb').read()
    else:
        nodes, ways, rels = parse(xml)
        for r in rels:
            if r.get('tags', {}).get('amenity') in ('university', 'college'):
                time.sleep(1); rel = fetch(f'https://api.openstreetmap.org/api/0.6/relation/{r["id"]}/full'); break
    walls, gates = add_boundary(data, xml, rel)
    json.dump(data, open(path, 'w'), separators=(',', ':'))
    inf = sum(length(pairs(x['p'])) for x in walls if x.get('inf')); tot = sum(length(pairs(x['p'])) for x in walls)
    print(f'{len(walls)} walls, {tot:.0f} m ({inf:.0f} m inferred along the campus outline); {len(gates)} gates '
          f'({sum(1 for g in gates if g.get("inf"))} inferred from roads through the wall)')
    for g in gates: print(f'  {g["id"]:>14} {g["kind"]:>7} w {g["w"]:>5} at ({g["x"]:.0f}, {g["z"]:.0f})  {g["name"]}')


if __name__ == '__main__':
    main()

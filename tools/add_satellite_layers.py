"""Add satellite-derived layers to a baked campus (data/<name>.json), on top of OpenStreetMap:

1. Buildings OSM is missing, from Microsoft's Global ML Building Footprints (traced by machine learning from
   satellite imagery, ODbL). A footprint already covered by an OSM building is skipped; the rest get an estimated
   height from their size (the dataset has no heights here) and the id prefix "ms".
2. The railway (railway=rail ways from the OSM API), which the original bake did not keep: paths with k "rail",
   one per track; w is the 6 m corridor kept clear of trees and grass (the game lays 1.676 m broad gauge in it).

3. Trees where the satellite sees them (--chm): tree tops found in Meta and WRI's 1 m global canopy height map
   (CC BY 4.0, from satellite imagery), stored as data['canopy'] = flat [x, z, height m, ...]. src/trees.js plants
   these instead of its made-up scatter. Needs rasterio (reads only the window it needs, over HTTP).

Idempotent: earlier "ms" buildings, "rail" paths and the canopy are replaced.

  python3 tools/add_satellite_layers.py --name vit --ms <footprints .csv.gz or URL> --chm <quadkey>
  python3 -m unittest tools/test_add_satellite_layers.py
"""
import argparse, gzip, io, json, os, sys, urllib.request
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_campus as fc

MS_CREDIT = 'Buildings OSM lacks: Microsoft Global ML Building Footprints (ODbL)'
CHM_CREDIT = 'Trees: High Resolution Canopy Height Maps by WRI and Meta (CC BY 4.0)'
CHM_URL = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{}.tif'


def point_in(r, x, z):
    c = False
    for i in range(len(r)):
        (ax, az), (bx, bz) = r[i], r[i - 1]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax: c = not c
    return c


def centroid(r):
    return (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))


def covered(poly, osm_rings):
    """True if an OSM footprint already covers this one: its centre is inside an OSM building, an OSM building's
    centre is inside it, or 40 % or more of its corners are inside one OSM building."""
    cx, cz = centroid(poly)
    xs, zs = [p[0] for p in poly], [p[1] for p in poly]
    box = (min(xs), min(zs), max(xs), max(zs))
    for r, rb, rc in osm_rings:
        if rb[2] < box[0] or rb[0] > box[2] or rb[3] < box[1] or rb[1] > box[3]: continue
        if point_in(r, cx, cz) or point_in(poly, *rc): return True
        if sum(point_in(r, x, z) for x, z in poly) >= 0.4 * len(poly): return True
    return False


def ms_height(a):
    """Metres from footprint area: sheds and houses low, campus blocks taller (no height data for India)."""
    if a < 60: return 3.5
    if a < 180: return 6.5
    if a < 500: return 9.5
    if a < 1500: return 12.5
    return 15.5


def merge_ms(data, features, proj):
    half_w, half_d = (data['terrain']['dx'] * (data['terrain']['nx'] - 1)) / 2, (data['terrain']['dz'] * (data['terrain']['nz'] - 1)) / 2
    osm = [b for b in data['buildings'] if not b['id'].startswith('ms')]
    rings = []
    for b in osm:
        f = b['rings'][0]; r = [(f[i], f[i + 1]) for i in range(0, len(f), 2)]
        xs, zs = [p[0] for p in r], [p[1] for p in r]
        rings.append((r, (min(xs), min(zs), max(xs), max(zs)), centroid(r)))
    added = []
    for k, f in enumerate(features):
        ring = f['geometry']['coordinates'][0]
        r = [proj(lat, lon) for lon, lat in ring[:-1]]
        if len(r) < 3: continue
        cx, cz = centroid(r)
        if abs(cx) > half_w - 5 or abs(cz) > half_d - 5: continue  # outside the baked world
        r = fc.simplify_ring(r, 0.4)
        a = fc.signed_area(r) if len(r) >= 3 else 0
        if abs(a) < 15 or abs(a) / fc.perimeter(r) < 0.6: continue  # tiny or a sliver
        if a < 0: r = r[::-1]
        if covered(r, rings): continue
        a = abs(a)
        b = {'id': f'ms{k}', 'h': ms_height(a), 'rings': [fc.flat(r)]}
        if a < 60: b['kind'] = 'shed'
        added.append(b)
    data['buildings'] = osm + added
    if MS_CREDIT not in data['credits']: data['credits'].append(MS_CREDIT)
    return len(added)


def rails_from_osm(xml_bytes, proj, half_w, half_d):
    """railway=rail ways (not sidings in yards outside the world) as track centre lines."""
    root = ET.fromstring(xml_bytes)
    nd = {n.get('id'): (float(n.get('lat')), float(n.get('lon'))) for n in root.iter('node') if n.get('lat')}
    out = []
    for w in root.iter('way'):
        t = {x.get('k'): x.get('v') for x in w.iter('tag')}
        if t.get('railway') != 'rail': continue
        pts = [proj(*nd[n.get('ref')]) for n in w.iter('nd') if n.get('ref') in nd]
        if len(pts) < 2 or not any(abs(x) <= half_w and abs(z) <= half_d for x, z in pts): continue
        p = fc.simplify_line(pts, 0.3)
        e = {'k': 'rail', 'w': 6.0, 'p': fc.flat(p), 'id': f'w{w.get("id")}'}
        if t.get('usage') == 'main': e['main'] = 1
        out.append(e)
    return out


def tree_tops(chm, px_m, min_h=2.0, min_gap=3.0):
    """Tree tops in a canopy height grid (metres, row 0 north): local maxima of a lightly smoothed copy, at least
    min_h tall, then thinned so no two are closer than max(min_gap, 0.3 x height) (a crown keeps one top).
    Returns [(row, col, height)], tallest first."""
    import numpy as np
    from scipy import ndimage
    h = ndimage.gaussian_filter(chm.astype(np.float32), 1.0)
    peak = (h == ndimage.maximum_filter(h, size=5)) & (h >= min_h)
    rows, cols = np.nonzero(peak)
    order = np.argsort(-h[rows, cols])
    kept, grid, cell = [], {}, min_gap * 3
    for i in order:
        r, c, ht = int(rows[i]), int(cols[i]), float(h[rows[i], cols[i]])
        y, x = r * px_m, c * px_m
        gap = max(min_gap, 0.3 * ht)
        gx, gy = int(x // cell), int(y // cell)
        if any((x - a) ** 2 + (y - b) ** 2 < max(gap, g) ** 2
               for dx in (-1, 0, 1) for dy in (-1, 0, 1) for a, b, g in grid.get((gx + dx, gy + dy), ())): continue
        grid.setdefault((gx, gy), []).append((x, y, gap)); kept.append((r, c, ht))
    return kept


def canopy(data, quadkey, proj):
    """Read the canopy height window over the bbox and return flat [x, z, h, ...] tree tops in local metres."""
    import math, rasterio
    from rasterio.windows import from_bounds
    from rasterio.warp import transform_bounds
    s, w, n, e = data['bbox']
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif'):
        with rasterio.open('/vsicurl/' + CHM_URL.format(quadkey)) as src:
            win = from_bounds(*transform_bounds('EPSG:4326', src.crs, w, s, e, n), src.transform)
            chm, tr = src.read(1, window=win), src.window_transform(win)
    R = 6378137.0
    px_m = tr.a * math.cos(math.radians((s + n) / 2))  # web-mercator pixels shrink to ground metres by cos(lat)
    out = []
    for r, c, ht in tree_tops(chm, px_m):
        mx, my = tr.c + (c + 0.5) * tr.a, tr.f + (r + 0.5) * tr.e
        lon, lat = math.degrees(mx / R), math.degrees(2 * math.atan(math.exp(my / R)) - math.pi / 2)
        x, z = proj(lat, lon)
        out += [round(x, 1), round(z, 1), round(ht, 1)]
    return out


def rail_routes(xml_bytes, proj, half_w, half_d):
    """Through routes for trains: start at each main-line track that leaves the world on the east, then at every
    junction keep going on the way that turns least (main lines first), until the line leaves the world or ends.
    Returns [flat [x, z, ...]] centre lines, one per starting track."""
    import math
    root = ET.fromstring(xml_bytes)
    nd = {n.get('id'): proj(float(n.get('lat')), float(n.get('lon'))) for n in root.iter('node') if n.get('lat')}
    ways = []
    for w in root.iter('way'):
        t = {x.get('k'): x.get('v') for x in w.iter('tag')}
        if t.get('railway') != 'rail' or t.get('service') in ('siding', 'yard', 'spur'): continue
        ids = [n.get('ref') for n in w.iter('nd') if n.get('ref') in nd]
        if len(ids) >= 2: ways.append({'ids': ids, 'main': t.get('usage') == 'main'})
    at = {}
    for k, w in enumerate(ways):
        for i, n in enumerate(w['ids']): at.setdefault(n, []).append((k, i))
    out_of = lambda p: abs(p[0]) > half_w or abs(p[1]) > half_d
    heading = lambda a, b: math.atan2(nd[b][1] - nd[a][1], nd[b][0] - nd[a][0])
    routes = []
    starts = [k for k, w in enumerate(ways) if w['main'] and (out_of(nd[w['ids'][0]]) or out_of(nd[w['ids'][-1]]))
              and max(nd[w['ids'][0]][0], nd[w['ids'][-1]][0]) > half_w * 0.9]
    for k in starts:
        ids = ways[k]['ids'] if nd[ways[k]['ids'][0]][0] > nd[ways[k]['ids'][-1]][0] else ways[k]['ids'][::-1]  # east to west
        path, used = list(ids), {k}
        while len(path) < 5000:
            end, prev = path[-1], path[-2]
            h0, best = heading(prev, end), None
            for j, i in at.get(end, []):
                if j in used: continue
                w = ways[j]['ids']
                for step in ((1,) if i == 0 else (-1,) if i == len(w) - 1 else (1, -1)):
                    nxt = w[i + step]
                    turn = abs((heading(end, nxt) - h0 + math.pi) % (2 * math.pi) - math.pi)
                    if turn > 0.35: continue  # trains do not turn sharply at a switch
                    score = turn - (0.2 if ways[j]['main'] else 0)
                    if best is None or score < best[0]: best = (score, j, i, step)
            if not best: break
            _, j, i, step = best
            used.add(j)
            w = ways[j]['ids']
            path += w[i + step::step] if step > 0 else w[i + step::-1]
            if out_of(nd[path[-1]]): break
        pts = [nd[n] for n in path]
        keep = [i for i, p in enumerate(pts) if abs(p[0]) <= half_w + 600 and abs(p[1]) <= half_d + 600]  # trains appear
        if len(keep) < 2: continue                                                                      # 600 m out
        routes.append(fc.flat(fc.simplify_line(pts[keep[0]:keep[-1] + 1], 0.3)))
    return routes


def load_ms(src, bbox):
    raw = urllib.request.urlopen(src, timeout=300).read() if src.startswith('http') else open(src, 'rb').read()
    s, w, n, e = bbox
    feats = []
    for line in gzip.GzipFile(fileobj=io.BytesIO(raw)) if raw[:2] == b'\x1f\x8b' else io.BytesIO(raw):
        try: f = json.loads(line)
        except ValueError: continue
        c = f['geometry']['coordinates'][0]
        lon, lat = sum(p[0] for p in c) / len(c), sum(p[1] for p in c) / len(c)
        if s <= lat <= n and w <= lon <= e: feats.append(f)
    return feats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--name', default='vit')
    ap.add_argument('--ms', help='Microsoft footprints .csv.gz (local path or URL) for the area')
    ap.add_argument('--no-rail', action='store_true')
    ap.add_argument('--chm', help='quadkey of the canopy height tile (level 9) covering the bbox, e.g. 123312202')
    a = ap.parse_args()
    path = os.path.join(fc.OUT, f'{a.name}.json')
    data = json.load(open(path))
    proj = fc.Proj(*data['center'])
    t = data['terrain']; half_w, half_d = t['dx'] * (t['nx'] - 1) / 2, t['dz'] * (t['nz'] - 1) / 2
    s, w, n, e = data['bbox']
    if a.ms:
        print('Microsoft footprints added:', merge_ms(data, load_ms(a.ms, data['bbox']), proj))
    if not a.no_rail:
        req = urllib.request.Request(f'https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}', headers={'User-Agent': fc.UA})
        xml = urllib.request.urlopen(req, timeout=180).read()
        rails = rails_from_osm(xml, proj, half_w, half_d)
        data['paths'] = [p for p in data['paths'] if p['k'] != 'rail'] + rails
        data['railRoutes'] = rail_routes(xml, proj, half_w, half_d)
        print('rail tracks:', len(rails), 'through routes for trains:', [round(sum(1 for _ in r) / 2) for r in data['railRoutes']])
    if a.chm:
        data['canopy'] = canopy(data, a.chm, proj)
        if CHM_CREDIT not in data['credits']: data['credits'].append(CHM_CREDIT)
        print('tree tops from the canopy height map:', len(data['canopy']) // 3)
    json.dump(data, open(path, 'w'), separators=(',', ':'))
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()

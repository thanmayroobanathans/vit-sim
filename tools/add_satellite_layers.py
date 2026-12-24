"""Add satellite-derived layers to a baked campus (data/<name>.json), on top of OpenStreetMap:

1. Buildings OSM is missing, from Microsoft's Global ML Building Footprints (traced by machine learning from
   satellite imagery, ODbL). A footprint already covered by an OSM building is skipped; the rest get an estimated
   height from their size (the dataset has no heights here) and the id prefix "ms".
2. The railway (railway=rail ways from the OSM API), which the original bake did not keep: paths with k "rail",
   one per track; w is the 6 m corridor kept clear of trees and grass (the game lays 1.676 m broad gauge in it).

Idempotent: earlier "ms" buildings and "rail" paths are replaced.

  python3 tools/add_satellite_layers.py --name vit --ms <footprints .csv.gz or URL>
  python3 -m unittest tools/test_add_satellite_layers.py
"""
import argparse, gzip, io, json, os, sys, urllib.request
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_campus as fc

MS_CREDIT = 'Buildings OSM lacks: Microsoft Global ML Building Footprints (ODbL)'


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
        print('rail tracks:', len(rails))
    json.dump(data, open(path, 'w'), separators=(',', ':'))
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()

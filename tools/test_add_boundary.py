"""Tests for add_boundary.py: python3 -m unittest tools/test_add_boundary.py"""
import math, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import add_boundary as ab
import fetch_campus as fc

C = (12.97, 79.16)
proj = fc.Proj(*C)


def osm(nodes, ways, rels=()):
    """XML from local points: nodes {id: (x, z, tags)}, ways {id: ([node ids], tags)}, rels [(id, [(way, role)], tags)]"""
    tag = lambda t: ''.join(f'<tag k="{k}" v="{v}"/>' for k, v in t.items())
    out = ['<osm>']
    for i, (x, z, t) in nodes.items():
        lat, lon = proj.inv(x, z); out.append(f'<node id="{i}" lat="{lat:.9f}" lon="{lon:.9f}">{tag(t)}</node>')
    for i, (ids, t) in ways.items():
        out.append(f'<way id="{i}">' + ''.join(f'<nd ref="{n}"/>' for n in ids) + tag(t) + '</way>')
    for i, mem, t in rels:
        out.append(f'<relation id="{i}">' + ''.join(f'<member type="way" ref="{w}" role="{r}"/>' for w, r in mem) + tag(t) + '</relation>')
    return ('\n'.join(out) + '</osm>').encode()


def campus(extra_nodes=None, extra_ways=None):
    """A 200 x 200 m walled campus: outline north and east untagged (inferred), south and west mapped as a wall."""
    N = {1: (-100, -100, {}), 2: (100, -100, {}), 3: (100, 100, {}), 4: (-100, 100, {}), **(extra_nodes or {})}
    W = {10: ([1, 2, 3], {}), 11: ([3, 4, 1], {'barrier': 'wall'}), **(extra_ways or {})}
    R = [(20, [(10, 'outer'), (11, 'outer')], {'type': 'multipolygon', 'amenity': 'university'})]
    return osm(N, W, R)


def data_with(**kw):
    d = {'v': 1, 'name': 't', 'center': list(C), 'bbox': [0, 0, 0, 0], 'credits': ['OSM'],
         'terrain': {'x0': -500, 'z0': -500, 'dx': 10, 'dz': 10, 'nx': 101, 'nz': 101},
         'buildings': [], 'paths': [], 'places': []}
    d.update(kw); return d


class Geometry(unittest.TestCase):
    def test_runs_outside_cuts_where_a_building_is(self):
        runs = ab.runs_outside([(0, 0), (100, 0)], lambda x, z: 40 <= x <= 60)
        self.assertEqual(len(runs), 2)
        self.assertAlmostEqual(runs[0][-1][0], 39, delta=1.01); self.assertAlmostEqual(runs[1][0][0], 61, delta=1.01)

    def test_runs_keep_corners(self):
        r = ab.runs_outside([(0, 0), (10, 0), (10, 10)], lambda x, z: False)
        self.assertEqual([tuple(map(round, q)) for q in r[0]], [(0, 0), (10, 0), (10, 10)])

    def test_segment_hit(self):
        self.assertIsNotNone(ab.seg_hit((0, 0), (10, 0), (5, -5), (5, 5)))
        self.assertIsNone(ab.seg_hit((0, 0), (10, 0), (15, -5), (15, 5)))


class Walls(unittest.TestCase):
    def test_outline_becomes_inferred_wall_and_mapped_wall_is_kept_once(self):
        d = data_with()
        walls, gates = ab.add_boundary(d, campus())
        inf = [w for w in walls if w.get('inf')]; real = [w for w in walls if not w.get('inf')]
        self.assertEqual(len(real), 1); self.assertEqual(real[0]['id'], 'w11'); self.assertEqual(real[0]['h'], 2.4)
        self.assertEqual(len(inf), 1); self.assertAlmostEqual(ab.length(ab.pairs(inf[0]['p'])), 400, delta=2)
        self.assertEqual(gates, [])

    def test_walls_far_from_campus_are_left_out_and_fence_height(self):
        N = {30: (300, 300, {}), 31: (350, 300, {}), 32: (0, 50, {}), 33: (30, 50, {})}
        W = {40: ([30, 31], {'barrier': 'wall'}), 41: ([32, 33], {'barrier': 'fence', 'height': '1.5'})}
        walls, _ = ab.add_boundary(data_with(), campus(N, W))
        ids = {w['id']: w for w in walls}
        self.assertNotIn('w40', ids); self.assertEqual(ids['w41']['k'], 'fence'); self.assertEqual(ids['w41']['h'], 1.5)

    def test_outline_through_a_building_is_cut(self):
        b = {'id': 'w1', 'h': 10, 'rings': [[-20, -110, 20, -110, 20, -90, -20, -90]]}
        walls, _ = ab.add_boundary(data_with(buildings=[b]), campus())
        north = [w for w in walls if w.get('inf')]
        self.assertEqual(len(north), 2, 'the north stretch is split by the building')


class Gates(unittest.TestCase):
    def test_gate_node_snaps_to_wall_and_is_named_by_ref(self):
        N = {50: (0, -96, {'barrier': 'gate', 'ref': '6', 'locked': 'yes'})}
        _, gates = ab.add_boundary(data_with(), campus(N))
        self.assertEqual(len(gates), 1); g = gates[0]
        self.assertEqual(g['name'], 'Gate 6'); self.assertAlmostEqual(g['z'], -100, delta=0.2); self.assertEqual(g['locked'], 1)
        self.assertAlmostEqual(abs(math.cos(g['yaw'])), 1, places=3, msg='runs along the east-west wall')
        self.assertGreater(g['z'] + math.cos(g['yaw']) * g['side'] * 4, g['z'], 'side points into the campus (south)')

    def test_road_through_wall_makes_an_inferred_gate_and_merges_with_a_node(self):
        roads = [{'k': 'road', 'w': 7, 'p': [100 - 50, 0, 100 + 50, 0]},   # through the east wall: inferred
                 {'k': 'road', 'w': 6, 'p': [0, -150, 3, -60]},            # through the north wall, at the gate node
                 {'k': 'path', 'w': 2, 'p': [-150, 30, -50, 30]},           # foot path through the west wall
                 {'k': 'road', 'w': 6, 'p': [-80, 95, 40, 105]}]            # grazes the south wall at ~5 deg: not a gate
        places = [{'name': 'Hostel Road', 'x': 120, 'z': 10}]
        N = {50: (0, -96, {'barrier': 'gate', 'motor_vehicle': 'no', 'foot': 'yes'})}
        _, gates = ab.add_boundary(data_with(paths=roads, places=places), campus(N))
        self.assertEqual(len(gates), 3)
        east = [g for g in gates if g['x'] > 90][0]
        self.assertEqual((east['kind'], east['w'], east['inf']), ('vehicle', 8.0, 1)); self.assertEqual(east['name'], 'Gate near Hostel Road')
        north = [g for g in gates if g['z'] < -90][0]
        self.assertEqual(north['kind'], 'vehicle', 'a road crosses the mapped foot gate'); self.assertGreaterEqual(north['w'], 6)
        west = [g for g in gates if g['x'] < -90][0]
        self.assertEqual(west['kind'], 'foot'); self.assertLess(west['w'], 4)

    def test_named_gate_building_names_the_gate(self):
        roads = [{'k': 'road', 'w': 5, 'p': [40, -150, 40, -50]}]
        places = [{'name': '3A Gate', 'x': 45, 'z': -92}]
        _, gates = ab.add_boundary(data_with(paths=roads, places=places), campus())
        self.assertEqual(gates[0]['name'], '3A Gate')

    def test_main_gate_reroutes_the_outline_through_the_gate_line(self):
        # outline 20 m outside the gate line (z 390), like OSM at VIT; the gate node is on the line itself
        N = {1: (500, 410, {}), 2: (740, 410, {}), 3: (740, 600, {}), 4: (500, 600, {}),
             9: (620, 390, {'barrier': 'gate'})}
        xml = osm(N, {10: ([1, 2, 3, 4, 1], {})}, [(20, [(10, 'outer')], {'amenity': 'university'})])
        places = [{'name': 'Main Gate Fountain', 'x': 622, 'z': 360}]
        d = data_with(places=places, terrain={'x0': -1000, 'z0': -1000, 'dx': 20, 'dz': 20, 'nx': 101, 'nz': 101})
        walls, gates = ab.add_boundary(d, xml)
        g = [g for g in gates if g['kind'] == 'main']
        self.assertEqual(len(g), 1); self.assertEqual(g[0]['name'], 'Main Gate')
        self.assertAlmostEqual(g[0]['x'], 619.5); self.assertAlmostEqual(g[0]['z'], 390, delta=0.1); self.assertEqual(g[0]['w'], 27.0)
        line = [w for w in walls if w['id'].startswith('main')][0]
        self.assertIn(606.0, line['p']); self.assertIn(633.0, line['p'])


class Idempotent(unittest.TestCase):
    def test_rerun_replaces_and_keeps_key_order(self):
        d = data_with(paths=[{'k': 'road', 'w': 7, 'p': [50, 0, 150, 0]}])
        keys = list(d)
        ab.add_boundary(d, campus()); w1 = len(d['walls']); g1 = len(d['gates'])
        ab.add_boundary(d, campus())
        self.assertEqual((len(d['walls']), len(d['gates'])), (w1, g1))
        self.assertEqual(d['credits'].count(ab.CREDIT), 1)
        self.assertEqual(list(d)[:len(keys)], keys)


if __name__ == '__main__':
    unittest.main()

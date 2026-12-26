"""Tests for add_walkways.py: python3 -m unittest tools/test_add_walkways.py (needs node for the doors)"""
import copy, math, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import add_walkways as aw
import fetch_campus as fc

proj = fc.Proj(12.97, 79.16)


def rect(x0, z0, x1, z1):  # counter-clockwise in (x, z) like the bake's outer rings
    r = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    if fc.signed_area(r) < 0: r = r[::-1]
    return fc.flat(r)


def world_data(buildings, paths, canopy=()):
    return {'credits': [], 'buildings': [{'id': i, 'h': 9, 'rings': [r]} for i, r in buildings], 'paths': paths,
            'areas': [{'k': 'campus', 'rings': [rect(-150, -150, 150, 150)]}], 'canopy': list(canopy)}


def samples(p, step=0.25):
    q = aw.pts(p['p'])
    for a, b in zip(q, q[1:]):
        n = max(1, int(math.dist(a, b) / step))
        for i in range(n + 1): yield (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)


def ring_dist(r, x, z):
    q = aw.pts(r)
    return min(aw.seg_closest(x, z, *a, *b)[0] for a, b in zip(q, q[1:] + q[:1]))


ROAD = {'k': 'road', 'w': 7, 'p': [-140, 0, 140, 0]}


class Osm(unittest.TestCase):
    def test_adds_only_what_the_bake_lacks(self):
        a, b, c = proj.inv(0, -20), proj.inv(40, -20), proj.inv(0, 30)
        d = proj.inv(30, 30)
        sq = [proj.inv(60, 60), proj.inv(80, 60), proj.inv(80, 80), proj.inv(60, 80)]
        xml = f"""<osm><node id="1" lat="{a[0]}" lon="{a[1]}"/><node id="2" lat="{b[0]}" lon="{b[1]}"/>
          <node id="3" lat="{c[0]}" lon="{c[1]}"/><node id="4" lat="{d[0]}" lon="{d[1]}"/>
          {''.join(f'<node id="{10 + i}" lat="{p[0]}" lon="{p[1]}"/>' for i, p in enumerate(sq))}
          <way id="5"><nd ref="1"/><nd ref="2"/><tag k="highway" v="footway"/></way>
          <way id="6"><nd ref="3"/><nd ref="4"/><tag k="highway" v="footway"/><tag k="footway" v="sidewalk"/></way>
          <way id="7"><nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="13"/><nd ref="10"/><tag k="highway" v="pedestrian"/><tag k="area" v="yes"/></way>
          <way id="8"><nd ref="3"/><nd ref="4"/><tag k="building" v="yes"/></way></osm>""".encode()
        baked = [{'k': 'path', 'w': 2.4, 'p': [0.3, -20.2, 40, -19.8]}]
        new, areas = aw.osm_missing(xml, proj, 500, 500, baked, [])
        self.assertEqual([(p['id'], p['k'], p['src']) for p in new], [('w6', 'path', 'osm')], 'the sidewalk only')
        self.assertEqual(len(areas), 1); self.assertEqual(areas[0]['k'], 'paving')
        self.assertGreater(fc.signed_area(aw.pts(areas[0]['rings'][0])), 0)


class Doors(unittest.TestCase):
    def test_plan_doors_come_from_plan_js(self):
        d = world_data([('a', rect(-20, 20, 20, 30))], [ROAD])
        doors = aw.doors_of(d, [0], d['paths'])
        self.assertEqual(len(doors['a']), 1, 'a shallow hall has one door')
        x, z = doors['a'][0]
        self.assertAlmostEqual(z, 20, delta=0.6, msg='on the long side facing the road')

    def test_connector_goes_round_a_building_never_through_it(self):
        # the hall's door faces the road, but a shed stands between them: the walk must go round it
        blds = [('hall', rect(-20, 30, 20, 40)), ('shed', rect(-8, 12, 8, 24))]
        d = world_data(blds, [ROAD])
        doors = aw.doors_of(d, [0], d['paths'])
        world = aw.make_world(d, (-150, -150, 150, 150), d['paths'])
        walks, st = aw.door_walks(d, world, {'hall': doors['hall']}, aw.known(d['paths']))
        self.assertEqual(st['joined'], 1, st)
        w = walks[0]
        self.assertEqual((w['k'], w['src'], w['why'], w['b']), ('walk', 'inferred', 'door', 'hall'))
        q = aw.pts(w['p'])
        self.assertLess(math.dist(q[0], doors['hall'][0]), 0.5, 'starts at the door')
        self.assertLess(abs(q[-1][1]), 0.2, 'ends on the road centre line')
        for x, z in samples(w):
            for bid, r in blds:
                self.assertFalse(aw.inside_rings([aw.pts(r)], x, z), f'inside {bid} at {x:.1f},{z:.1f}')
            self.assertGreater(ring_dist(blds[1][1], x, z), aw.CLEAR - 0.3, 'keeps clear of the shed')

    def test_connector_steps_round_a_real_tree(self):
        d = world_data([('hall', rect(-20, 20, 20, 30))], [ROAD], canopy=[0.4, 10, 12])
        doors = aw.doors_of(d, [0], d['paths'])
        world = aw.make_world(d, (-150, -150, 150, 150), d['paths'])
        walks, _ = aw.door_walks(d, world, doors, aw.known(d['paths']))
        self.assertEqual(len(walks), 1)
        self.assertGreater(min(math.dist(p, (0.4, 10)) for p in samples(walks[0])), aw.TRUNK - 0.3)

    def test_door_already_on_a_path_gets_no_walk(self):
        d = world_data([('hall', rect(-20, 20, 20, 30))], [ROAD, {'k': 'path', 'w': 2.4, 'p': [-30, 19, 30, 19]}])
        doors = aw.doors_of(d, [0], d['paths'])
        world = aw.make_world(d, (-150, -150, 150, 150), d['paths'])
        walks, st = aw.door_walks(d, world, doors, aw.known(d['paths']))
        self.assertEqual((len(walks), st['on_network']), (0, 1))


class Plinth(unittest.TestCase):
    def test_long_block_gets_a_walk_along_its_front(self):
        d = world_data([('long', rect(-40, 20, 40, 34))], [ROAD])
        world = aw.make_world(d, (-150, -150, 150, 150), d['paths'])
        roads = aw.Segs(); roads.add(-140, 0, 140, 0, 0)
        doors = aw.doors_of(d, [0], d['paths'])
        w = aw.plinth_walks(d, world, [0], doors, roads)
        self.assertEqual(len(w), 1)
        q = aw.pts(w[0]['p'])
        self.assertTrue(all(abs(z - (20 - 1.25)) < 0.2 for _, z in q), 'on the road side, 1.25 m out')
        self.assertGreater(math.dist(q[0], q[-1]), 70)

    def test_plinth_is_cut_where_another_building_stands(self):
        d = world_data([('long', rect(-40, 20, 40, 34)), ('kiosk', rect(-5, 15, 5, 19.5))], [ROAD])
        world = aw.make_world(d, (-150, -150, 150, 150), d['paths'])
        roads = aw.Segs(); roads.add(-140, 0, 140, 0, 0)
        w = aw.plinth_walks(d, world, [0], aw.doors_of(d, [0], d['paths']), roads)
        self.assertEqual(len(w), 2, 'two pieces, one each side of the kiosk')
        for p in w:
            for x, z in samples(p): self.assertFalse(-6 < x < 6, f'runs through the kiosk at {x:.1f}')


class Gaps(unittest.TestCase):
    def test_a_path_stopping_short_is_carried_on(self):
        paths = [ROAD, {'k': 'path', 'w': 2, 'p': [0, 60, 0, 12]}]
        d = world_data([], paths)
        world = aw.make_world(d, (-150, -150, 150, 150), paths)
        g = aw.gap_walks(paths, world)
        self.assertEqual(len(g), 1)
        self.assertEqual([round(v) for v in g[0]['p']], [0, 12, 0, 0])

    def test_no_bridge_through_a_building_or_sideways(self):
        paths = [ROAD, {'k': 'path', 'w': 2, 'p': [0, 60, 0, 12]}, {'k': 'path', 'w': 2, 'p': [40, 15, 50, 15]}]  # runs parallel to the road: no obvious gap
        d = world_data([('wall', rect(-10, 4, 10, 9))], paths)
        world = aw.make_world(d, (-150, -150, 150, 150), paths)
        self.assertEqual(aw.gap_walks(paths, world), [])


class Apply(unittest.TestCase):
    def test_rerun_replaces_additions_and_keeps_everything_else(self):
        d = world_data([('hall', rect(-20, 20, 20, 30))], [ROAD, {'k': 'rail', 'w': 6, 'p': [-140, -100, 140, -100], 'id': 'r'}])
        before = copy.deepcopy(d['paths'])
        quiet = lambda *a: None
        osm = [{'k': 'path', 'w': 2.4, 'p': [50, 50, 60, 60], 'src': 'osm', 'id': 'w9'}]
        s1 = aw.apply(d, osm, [], quiet); n1 = len(d['paths'])
        s2 = aw.apply(d, osm, [], quiet)
        self.assertEqual(n1, len(d['paths'])); self.assertEqual(s1, s2)
        self.assertEqual(d['paths'][:len(before)], before, 'original entries untouched and in order')
        self.assertEqual(s1['by_why']['door'], 1)
        self.assertEqual(sum(1 for c in d['credits'] if c.startswith('Walkways')), 1)


if __name__ == '__main__':
    unittest.main()

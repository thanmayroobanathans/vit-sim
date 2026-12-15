#!/usr/bin/env python3
"""python3 -m unittest tools/test_bake_props.py   (no network: a synthetic OSM extract)"""
import math, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_campus import Proj
import bake_props as bp

BBOX = [12.0, 79.0, 12.004, 79.004]
P = Proj((BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2)


def node(i, x, z, **tags):
    lat, lon = P.inv(x, z)
    return {'type': 'node', 'id': i, 'lat': lat, 'lon': lon, **({'tags': tags} if tags else {})}


def flat(r): return [v for p in r for v in p]


class Bake(unittest.TestCase):
    def setUp(self):
        sq = lambda h: [(-h, -h), (h, -h), (h, h), (-h, h)]
        # a 200 m road along x at z = 0, a footway along z at x = -60, a building north of the road, a real bench
        els = [node(1, -100, 0), node(2, 100, 0), node(3, -60, 10), node(4, -60, 90), node(9, 40, 30, amenity='bench'),
               node(10, 900, 900, amenity='bench'),  # outside the campus: dropped
               {'type': 'way', 'id': 5, 'nodes': [1, 2], 'tags': {'highway': 'residential'}},
               {'type': 'way', 'id': 6, 'nodes': [3, 4], 'tags': {'highway': 'footway'}}]
        bld = [(10, -30), (40, -30), (40, -10), (10, -10)]
        base = {'bbox': BBOX, 'areas': [{'k': 'campus', 'rings': [flat(sq(120))]}],
                'buildings': [{'id': 'w7', 'h': 10, 'rings': [flat(bld)]}],
                'places': [{'id': 'w7', 'kind': 'building=yes', 'x': 25, 'z': -20, 'name': 'Test Block'}]}
        self.out = bp.bake({'elements': els}, base, {'names': {'w7': {'name': 'TB · Test Block', 'tier': 1}}})
        self.bld = bld

    def rows(self, kind):
        r = self.out['props'][kind]; return [r[i:i + 3] for i in range(0, len(r), 3)]

    def test_real_nodes_kept_and_counted_as_osm(self):
        self.assertEqual(self.out['counts']['bench']['osm'], 1)
        x, z, _ = self.rows('bench')[0]
        self.assertAlmostEqual(x, 40, delta=0.2); self.assertAlmostEqual(z, 30, delta=0.2)

    def test_road_lamps_spaced_alternating_and_inferred(self):
        lamps = self.rows('lamp')
        self.assertEqual(self.out['counts']['lamp'], {'osm': 0, 'inferred': len(lamps)})
        self.assertGreaterEqual(len(lamps), 5)
        sides = [math.copysign(1, z) for _, z, _ in sorted(lamps)]
        self.assertTrue(all(a != b for a, b in zip(sides, sides[1:])), 'alternating sides')
        xs = sorted(x for x, _, _ in lamps)
        self.assertTrue(all(abs(b - a - bp.ROAD_STEP) < 0.2 for a, b in zip(xs, xs[1:])), 'regular spacing')
        for x, z, a in lamps:  # the head leans over the road: front (sin a, cos a) points toward z = 0
            self.assertLess(z * math.cos(a), 0)

    def test_nothing_inside_buildings_or_outside_campus(self):
        for kind in self.out['props']:
            for x, z, _ in self.rows(kind):
                self.assertFalse(bp.inside([self.bld], x, z), kind)
                self.assertTrue(abs(x) < 120 and abs(z) < 120, kind)

    def test_sign_outside_its_building_facing_the_road(self):
        (s,) = self.out['signs']
        self.assertEqual(s['name'], 'TB · Test Block')
        self.assertFalse(bp.inside([self.bld], s['x'], s['z']))
        self.assertGreater(s['z'], -10); self.assertLess(s['z'], -3.5)  # between the wall (z=-10) and the road edge
        self.assertAlmostEqual(math.cos(s['r']), 1, places=2)  # faces +z, toward the road

    def test_walk_and_ring_sampling(self):
        pts = bp.walk([(0, 0), (10, 0), (10, 10)], 5)
        self.assertEqual([(round(x, 6), round(z, 6)) for x, z, *_ in pts], [(2.5, 0), (7.5, 0), (10, 2.5), (10, 7.5)])
        self.assertEqual(len(bp.sample_ring([(0, 0), (4, 0), (4, 4), (0, 4)], 2)), 8)


if __name__ == '__main__':
    unittest.main()

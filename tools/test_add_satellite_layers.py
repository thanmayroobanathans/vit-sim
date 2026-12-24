"""Tests for add_satellite_layers.py: python3 -m unittest tools/test_add_satellite_layers.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import add_satellite_layers as sl
import fetch_campus as fc

proj = fc.Proj(12.97, 79.16)
D = 0.0003  # ~33 m


def square(lat, lon, d):
    return {'geometry': {'coordinates': [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]]}}


def data_with(osm_buildings):
    return {'center': [12.97, 79.16], 'credits': [], 'buildings': osm_buildings,
            'terrain': {'dx': 10, 'dz': 10, 'nx': 201, 'nz': 201}}


class Merge(unittest.TestCase):
    def setUp(self):
        r = [proj(12.97, 79.16), proj(12.97, 79.16 + D), proj(12.97 + D, 79.16 + D), proj(12.97 + D, 79.16)]
        if fc.signed_area(r) < 0: r = r[::-1]
        self.osm = {'id': 'w1', 'h': 12, 'rings': [fc.flat(r)]}

    def test_skips_footprints_osm_has_and_adds_the_rest(self):
        d = data_with([self.osm])
        feats = [square(12.97 + 0.00002, 79.16 + 0.00002, D * 0.95),  # same building, slightly shifted
                 square(12.972, 79.162, 0.0002),                        # a new ~22 m building
                 square(12.974, 79.164, 0.00003)]                       # a 3 m speck: too small
        self.assertEqual(sl.merge_ms(d, feats, proj), 1)
        new = [b for b in d['buildings'] if b['id'].startswith('ms')]
        self.assertEqual(len(new), 1)
        self.assertGreater(fc.signed_area([(new[0]['rings'][0][i], new[0]['rings'][0][i + 1]) for i in range(0, len(new[0]['rings'][0]), 2)]), 0, 'outer ring oriented like OSM ones')
        self.assertIn(sl.MS_CREDIT, d['credits'])

    def test_rerun_replaces_earlier_ms_buildings(self):
        d = data_with([self.osm])
        feats = [square(12.972, 79.162, 0.0002)]
        sl.merge_ms(d, feats, proj); sl.merge_ms(d, feats, proj)
        self.assertEqual(sum(b['id'].startswith('ms') for b in d['buildings']), 1)
        self.assertEqual(d['credits'].count(sl.MS_CREDIT), 1)

    def test_height_grows_with_footprint(self):
        self.assertLess(sl.ms_height(40), sl.ms_height(300))
        self.assertLess(sl.ms_height(300), sl.ms_height(3000))


class Rails(unittest.TestCase):
    def test_rail_ways_become_tracks(self):
        xml = b"""<osm><node id="1" lat="12.97" lon="79.15"/><node id="2" lat="12.971" lon="79.17"/>
          <node id="3" lat="12.98" lon="79.30"/><node id="4" lat="12.99" lon="79.31"/>
          <way id="5"><nd ref="1"/><nd ref="2"/><tag k="railway" v="rail"/><tag k="usage" v="main"/></way>
          <way id="6"><nd ref="3"/><nd ref="4"/><tag k="railway" v="rail"/></way>
          <way id="7"><nd ref="1"/><nd ref="2"/><tag k="railway" v="platform"/></way></osm>"""
        r = sl.rails_from_osm(xml, proj, 1200, 1200)
        self.assertEqual(len(r), 1, 'only the track inside the world, not the platform or a far line')
        self.assertEqual(r[0]['k'], 'rail'); self.assertEqual(r[0]['main'], 1); self.assertAlmostEqual(r[0]['w'], 6.0)


class Canopy(unittest.TestCase):
    def test_tree_tops_one_per_crown(self):
        import numpy as np
        chm = np.zeros((60, 60), np.uint8)
        yy, xx = np.mgrid[:60, :60]
        for cy, cx, h in ((15, 15, 12), (15, 22, 10), (45, 45, 8)):   # two crowns 7 m apart, one far away
            chm = np.maximum(chm, np.clip(h - 0.6 * np.hypot(yy - cy, xx - cx), 0, None).astype(np.uint8))
        chm[5, 50] = 2                                                  # a 2 m bush: too low
        tops = sl.tree_tops(chm, 1.0)
        self.assertEqual(len(tops), 3)
        self.assertEqual(tops[0][:2], (15, 15), 'tallest first, at its peak')
        self.assertTrue(all(t[2] >= 3 for t in tops))
        close = sl.tree_tops(chm, 1.0, min_gap=8)
        self.assertEqual(len(close), 2, 'crowns closer than the gap merge into the taller one')


if __name__ == '__main__':
    unittest.main()

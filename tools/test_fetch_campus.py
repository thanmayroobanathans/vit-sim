"""Tests for the OSM API source in fetch_campus.py: python3 -m unittest discover -s tools"""
import os, sys, unittest, urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_campus as fc

# A 40 x 40 m square building (4 levels), a named node, a lawn multipolygon with an unnamed member way, a footway,
# and a deleted node that must be ignored. Around lat 12.97, lon 79.16.
D = 0.00036  # ~40 m
XML = f"""<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <node id="1" lat="12.9700" lon="79.1600"/>
  <node id="2" lat="12.9700" lon="{79.16 + D}"/>
  <node id="3" lat="{12.97 + D}" lon="{79.16 + D}"/>
  <node id="4" lat="{12.97 + D}" lon="79.1600"/>
  <node id="5" lat="12.9695" lon="79.1595"><tag k="amenity" v="atm"/><tag k="name" v="Test ATM"/></node>
  <node id="6" lat="12.9690" lon="79.1590" visible="false"/>
  <node id="7" lat="12.9690" lon="79.1600"/>
  <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/>
    <tag k="building" v="university"/><tag k="building:levels" v="4"/><tag k="name" v="Test Block"/></way>
  <way id="11"><nd ref="5"/><nd ref="7"/><tag k="highway" v="footway"/></way>
  <way id="12"><nd ref="1"/><nd ref="2"/><nd ref="3"/></way>
  <way id="13"><nd ref="3"/><nd ref="4"/><nd ref="1"/></way>
  <relation id="20"><member type="way" ref="12" role="outer"/><member type="way" ref="13" role="outer"/>
    <tag k="type" v="multipolygon"/><tag k="landuse" v="grass"/><tag k="name" v="Test Lawn"/></relation>
</osm>""".encode()


class OsmApiSource(unittest.TestCase):
    def test_xml_matches_overpass_shape(self):
        els = {(e['type'], e['id']): e for e in fc.osm_xml_to_elements(XML)['elements']}
        self.assertNotIn(('node', 6), els)  # deleted
        self.assertEqual(els[('node', 1)]['lat'], 12.97)
        self.assertEqual(els[('way', 10)]['nodes'], [1, 2, 3, 4, 1])
        self.assertEqual(els[('way', 10)]['tags']['name'], 'Test Block')
        self.assertNotIn('tags', els[('way', 12)])
        self.assertEqual(els[('relation', 20)]['members'][0], {'type': 'way', 'ref': 12, 'role': 'outer'})

    def test_bake_takes_osmapi_data(self):
        osm = fc.osm_xml_to_elements(XML)
        bbox = [12.968, 79.158, 12.972, 79.162]
        proj = fc.Proj(12.97, 79.16)
        data = fc.bake(osm, proj, bbox, 't', 8, lambda *a: None)
        b = next(b for b in data['buildings'] if b['id'] == 'w10')
        self.assertEqual(b['name'], 'Test Block')
        self.assertAlmostEqual(b['h'], 4 * 3.6 + 1.5)
        self.assertEqual([a['name'] for a in data['areas']], ['Test Lawn'])  # relation stitched from two ways
        self.assertEqual(len(data['paths']), 1)
        names = {p['name']: p for p in data['places']}
        self.assertEqual(set(names), {'Test Block', 'Test ATM', 'Test Lawn'})
        self.assertEqual(names['Test ATM']['kind'], 'amenity=atm')
        self.assertEqual(names['Test Lawn']['id'], 'r20')
        x, z = proj(12.97 + D / 2, 79.16 + D / 2)
        self.assertAlmostEqual(names['Test Block']['x'], x, delta=6)  # centroid of the ring's nodes
        self.assertAlmostEqual(names['Test Block']['z'], z, delta=6)

    def test_splits_into_four_tiles_when_too_big(self):
        calls = []
        class Resp:
            def __init__(self, body): self.body = body
            def read(self): return self.body
            def __enter__(self): return self
            def __exit__(self, *a): return False
        def fake(req, timeout):
            calls.append(req.full_url)
            if len(calls) == 1: raise urllib.error.HTTPError(req.full_url, 400, 'too many nodes', {}, None)
            return Resp(XML)
        with mock.patch.object(fc.urllib.request, 'urlopen', fake), mock.patch.object(fc.time, 'sleep'):
            osm = fc.osmapi(12.96, 79.15, 12.98, 79.17)
        self.assertEqual(len(calls), 5)
        self.assertIn('bbox=79.15,12.96,79.17,12.98', calls[0])  # API order: west,south,east,north
        ids = [(e['type'], e['id']) for e in osm['elements']]
        self.assertEqual(len(ids), len(set(ids)))  # tiles overlap: each element kept once
        self.assertTrue(all(c.startswith(fc.OSMAPI) for c in calls))



class DemGrid(unittest.TestCase):
    def test_bilinear_in_lat_lon(self):
        import json, tempfile
        # 2 x 2 pixels: north row 10, 20; south row 30, 40. First pixel centre at (13.0, 79.0), 0.01 degree spacing.
        g = {'source': 'test DEM', 'lat0': 13.0, 'lon0': 79.0, 'dlat': 0.01, 'dlon': 0.01, 'rows': 2, 'cols': 2, 'h': [10, 20, 30, 40]}
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f: json.dump(g, f)
        heights, credit = fc.dem_grid(f.name)
        os.unlink(f.name)
        self.assertEqual(credit, 'test DEM')
        proj = fc.Proj(12.995, 79.005)  # centre of the four pixels
        self.assertAlmostEqual(heights(proj, 0, 0, 1, 1, 1, 1)[0], 25, places=3)
        x, z = proj(13.0, 79.0)  # exactly the north-west pixel
        self.assertAlmostEqual(heights(proj, x, z, 1, 1, 1, 1)[0], 10, places=3)


if __name__ == '__main__':
    unittest.main()

#!/usr/bin/env python3
"""Crop a Copernicus DEM GLO-30 tile (GeoTIFF, 1 arc-second, north-up) to a bbox and write a small JSON grid that
fetch_campus.py --dem reads with the standard library. Needs tifffile + imagecodecs + numpy (only this tool).

  python3 tools/dem_crop.py TILE.tif --bbox 12.9650,79.1500,12.9788,79.1704 --out data/dem/vit-glo30.json

Tile: https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N12_00_E079_00_DEM/Copernicus_DSM_COG_10_N12_00_E079_00_DEM.tif
"""
import argparse, json, math
import tifffile

ATTRIBUTION = ('Copernicus DEM GLO-30: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided '
               'under COPERNICUS by the European Union and ESA; all rights reserved')

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('tile'); ap.add_argument('--bbox', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--margin', type=int, default=3, help='extra pixels around the bbox')
    a = ap.parse_args()
    s, w, n, e = (float(v) for v in a.bbox.split(','))
    with tifffile.TiffFile(a.tile) as t:
        p = t.pages[0]
        sx, sy = p.tags[33550].value[:2]; lon0, lat0 = p.tags[33922].value[3:5]  # pixel size, top-left corner
        img = p.asarray()
    c0, c1 = math.floor((w - lon0) / sx) - a.margin, math.ceil((e - lon0) / sx) + a.margin
    r0, r1 = math.floor((lat0 - n) / sy) - a.margin, math.ceil((lat0 - s) / sy) + a.margin
    crop = img[r0:r1 + 1, c0:c1 + 1]
    out = {'source': ATTRIBUTION, 'lat0': lat0 - (r0 + 0.5) * sy, 'lon0': lon0 + (c0 + 0.5) * sx,  # centre of the first pixel
           'dlat': sy, 'dlon': sx, 'rows': crop.shape[0], 'cols': crop.shape[1],
           'h': [round(float(v), 2) for v in crop.ravel()]}  # rows from north to south
    with open(a.out, 'w') as f: json.dump(out, f, separators=(',', ':'))
    print(f'wrote {a.out}: {crop.shape[0]} x {crop.shape[1]}, {crop.min():.1f}..{crop.max():.1f} m')

if __name__ == '__main__':
    main()

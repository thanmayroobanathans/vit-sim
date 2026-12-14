# Data pipeline: real campus to compact game data

Everything is baked offline by scripts in `tools/`. The browser loads a few small gzip files and never calls
Overpass or a DEM service at runtime.

```
Overpass (OSM)  ──┐
DEM / LiDAR     ──┼─> tools/build_world.py ─> data/world.json (local metres)
style research  ──┘                          data/height.bin (grid)
                     tools/pack.py ─────────> data/pack/*.gz + manifest.json (what the page loads)
```

## 1. Pick the origin and bounds

- Origin: the most iconic open space (main quad, central lawn). World (0, 0, 0) is there and the ground there is
  y = 0. It makes debugging coordinates human.
- Core bounds: the walkable campus, typically 1-2.5 km across. Outer bounds: 3-5 km for terrain and far buildings
  so the horizon is real.
- Write `LAT0, LON0` and the bounding box (south, west, north, east) into `DESIGN.md` and one shared config file.

## 2. Overpass queries

Use https://overpass-turbo.eu to explore, then run the same query from a script against
`https://overpass-api.de/api/interpreter`. Be polite: one bake-time request, cached to `data/osm.json`, with a
descriptive User-Agent.

Everything the world needs, in one query (bbox order is south, west, north, east):

```
[out:json][timeout:180];
(
  way["building"](S,W,N,E);
  relation["building"](S,W,N,E);
  way["building:part"](S,W,N,E);
  way["highway"](S,W,N,E);
  way["landuse"~"grass|meadow|forest|recreation_ground|village_green"](S,W,N,E);
  way["leisure"~"park|garden|pitch|track|stadium|playground"](S,W,N,E);
  relation["leisure"~"park|garden|stadium"](S,W,N,E);
  way["natural"~"wood|scrub|water|grassland|sand"](S,W,N,E);
  relation["natural"~"wood|water"](S,W,N,E);
  way["waterway"](S,W,N,E);
  way["amenity"~"parking|university|college"](S,W,N,E);
  relation["amenity"~"university|college"](S,W,N,E);
  node["natural"="tree"](S,W,N,E);
  way["natural"="tree_row"](S,W,N,E);
  node["amenity"~"bench|fountain|bicycle_parking|waste_basket"](S,W,N,E);
  node["highway"="street_lamp"](S,W,N,E);
);
out body;
>;
out skel qt;
```

The campus outline itself (useful for bounds and the "you are on campus" region):

```
[out:json][timeout:60];
(
  way["amenity"="university"]["name"~"Your University"];
  relation["amenity"="university"]["name"~"Your University"];
);
out body; >; out skel qt;
```

Processing notes:
- Build a node table (id -> projected x, z), then walk ways. Relations (multipolygons) need their outer and inner
  member ways stitched end to end into closed rings.
- Simplify rings with Douglas-Peucker at ~0.4-0.6 m (buildings) and ~1 m (land cover). Drop buildings under
  ~12 m2 and holes under ~20 m2.
- Skip `building=roof` (canopies) and `building=construction` unless you want them; handle `building:part` for
  multi-height landmarks.
- Classify paths into a few surfaces (concrete walk, asphalt road, gravel path, pedestrian mall, steps) from
  `highway` and `surface`. Road width from `width`, `lanes`, or a table by `highway` type.
- Keep `name` on buildings and areas: it feeds the place-name banners and the minimap.

## 3. Projection to local metres

At campus scale (a few km) an equirectangular projection around the origin is accurate to centimetres:

```python
import math
LAT0, LON0 = 40.0, -75.0          # your origin
KX = 111320 * math.cos(math.radians(LAT0))   # metres per degree of longitude here
KZ = 110574                                   # metres per degree of latitude (close enough)
def proj(lat, lon):
    return ((lon - LON0) * KX, -(lat - LAT0) * KZ)   # +x east, +z south (three.js: -z is north)
def unproj(x, z):
    return (LAT0 - z / KZ, LON0 + x / KX)
```

Use the same function in every tool and in the browser (for a "go to lat, lon" debug command and for placing
real-world points). If a dataset arrives in Web Mercator (EPSG:3857) or a state plane / UTM CRS, convert to lat/lon
first (pyproj), then use `proj`.

Store coordinates as integers in decimetres in the JSON (`round(v * 10)`): smaller files, plenty precise.

## 4. Building heights

Priority order:
1. **Measured:** LiDAR or a DSM minus a DTM. Per footprint take the eave as a median height a little inside the
   outline and the ridge as a high percentile (~98th). Strip facade returns near the edges.
2. **OSM `height`** (metres; parse the first number).
3. **OSM `building:levels`:** `levels * 3.5..3.8 + 1.5` (institutional floors are tall).
4. **Type-based guess:**
   - houses 7 m; sheds, kiosks, carports 3.5 m; garages and warehouses 9 m;
   - anything else `min(9 + sqrt(area) / 6, 19)` metres, which keeps big unknown halls plausible.
5. **Manual overrides** for landmarks, from research (official dimensions, photos with known references).

Also record roof shape (`roof:shape`, or measured: flat if most of the roof slopes under ~12 deg, pitched if it
slopes 15-60 deg in 2 or 4 directions). Pitched footprints get straight-skeleton hip or gable roofs, baked offline
into triangles.

Keep a small style table per building or archetype (JSON): wall, trim, roof and glass colours, roof shape and
pitch, floor height, window type, width and spacing, ground-floor treatment (arcade, storefront, glass), plinth,
cornice, confidence and source links. Unnamed buildings get archetype rules (by tag, size, area) instead of one
entry each.

## 5. Terrain sources

| Source | Coverage | Resolution | Notes |
|---|---|---|---|
| USGS 3DEP DEM | USA | 1 m (many areas), 1/3 arc-second (~10 m) | The National Map downloader; public domain |
| USGS 3DEP LiDAR point clouds | USA | ~1-8 pts/m2 | Entwine Point Tiles on the public AWS bucket `usgs-lidar-public`; read with PDAL; gives ground, buildings and trees |
| Copernicus GLO-30 | Global | 30 m | Free; surface model (includes buildings and trees), fine for far terrain |
| National LiDAR programmes | e.g. UK (EA), NL (AHN), DK, CH (swisstopo), FR (IGN), NZ (LINZ) | 0.5-2 m | Usually open licences; check attribution terms |
| OpenTopography | Global portal | varies | One place to find and clip many of the above |
| SRTM | Global | 30 m | Older and noisier; a fallback |

Recipe:
- Core grid at 2-5 m, outer grid at 10-30 m. Resample onto a regular grid in local metres (rows along +z).
- From LiDAR, average class-2 (ground) returns per cell, remove spikes against a 5x5 median, and fill holes under
  buildings and dense canopy by interpolation.
- Subtract the ground height at the origin so y = 0 there.
- Store as Float32 for the pipeline; for the web pack, integer centimetres with a predictor and gzip.
- Buildings: level pad = median DTM along the outline. Write it into the building record.

If no good DEM exists, a flat campus at y = 0 is a legitimate first version. Add terrain once the rest works.

## 6. Trees

- OSM `natural=tree` nodes and `tree_row` ways where mapped.
- LiDAR: local maxima of the vegetation-class canopy height model, giving [x, z, height, crown radius].
- Otherwise: scatter in `natural=wood` and park polygons with clustered (Poisson-disc plus grove noise) placement,
  denser at edges along paths, never on paths or inside buildings.
- Special avenues (a palm drive, an elm walk) are worth placing by rule along the named road at the measured spacing.

## 7. Packing it small

Goals: the whole world in a few MB over the wire, decoded in well under a second.

- One `world.json.gz` for vectors (buildings, roads, areas, names, styles), with coordinates as decimetre integers
  and long property names shortened.
- Binary containers for big numeric arrays (heights, trees, roof triangles): a tiny header (magic, header length,
  JSON listing each array's name, type, count and offset) followed by 8-byte-aligned typed arrays.
- Heights: integer centimetres, predicted from neighbours (e.g. the LOCO-I / MED predictor), store residuals as
  int8 with escapes for large jumps. Byte-shuffle wider arrays (all low bytes, then high bytes) before gzip.
- Gzip every file (zopfli for the last few percent) and inflate in the browser with `DecompressionStream('gzip')`.
  This works from any static host with no server configuration.
- A `manifest.json` with file names and byte sizes, which is the loading bar's denominator.
- Keep a `?rawdata` switch that loads the unpacked files, and a verify script that decodes the pack and compares it
  to the raw data.
- If startup does slow, deterministic work (pushing coplanar faces apart, building collision indices), bake its
  result into a boot pack keyed by a hash of the inputs, and recompute when the hash does not match.

## 8. Licensing and attribution

- **OpenStreetMap** data is under the ODbL. Show "(c) OpenStreetMap contributors" visibly in the game (a corner
  credit is fine) and in the README, linking to https://www.openstreetmap.org/copyright. A baked derivative
  database you distribute (your `world.json`) is also ODbL: say so in the README.
- **USGS 3DEP** is public domain; credit it anyway. **Copernicus** DEM requires its attribution line.
  National datasets vary: read and follow each licence.
- **Photos** used for reference are not shipped. Do not copy data from Google or Apple map products, and do not
  import Google 3D Tiles, third-party models or Minecraft maps; look at them, then model it yourself.
- **Animation clips and fonts:** use CC0 or OFL sources and keep their licence notes in the repo.
- University names and logos can be trademarks. Keep the game clearly unofficial unless the university says
  otherwise, and do not use the official seal.

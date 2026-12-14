# Campus toolkit

A small, runnable starter that turns any bounding box into a walkable 3D campus in the browser: real building
footprints and paths from OpenStreetMap, real terrain from open elevation data, batched and lit so it runs fast,
with a third-person character and the debug handles a coding agent needs to check its own work.

It is the code behind the campus-simulator skill (https://stanfordsimulator.com/skill) and the campus-landmarks
skill (https://stanfordsimulator.com/landmarks), distilled from Stanford Simulator. It carries the techniques, not
a look: the defaults are a neutral clay model, and your campus should end up looking like itself.

Plain ES modules and three.js from a pinned CDN. No build step, no dependencies beyond Python 3 and a browser.

## Quick start (5 minutes)

```sh
cd toolkit
python3 tools/serve.py 5390            # serves this folder on http://127.0.0.1:5390 (no cache)
# open http://127.0.0.1:5390/          -> the offline sample campus (data/sample.json)
```

Your own campus:

```sh
python3 tools/fetch_campus.py --name mycampus --center 40.3487,-74.6593 --radius 600
#   or: --bbox south,west,north,east
# open http://127.0.0.1:5390/?data=mycampus
```

`fetch_campus.py` sends one Overpass query and about a dozen elevation requests (it waits and retries politely if
a free service is busy), then writes `data/mycampus.json`. Keep the area to about 1-2 km across. Add `--flat` to
skip elevation. `python3 tools/fetch_campus.py --demo` regenerates the synthetic sample.

Controls: click the view (pointer lock) and move the mouse to look, WASD or arrows to walk, Shift to run, Space to
jump.

## Folder map

```
index.html              canvas, the HTML loading bar, credit line, import map for three.js
tools/fetch_campus.py   bbox -> data/<name>.json (OSM + elevation, projected to local metres)
tools/serve.py          no-cache local server; receives snapshots into .snaps/
data/sample.json        a made-up campus so everything runs offline
src/main.js             loads the data, builds the world in stages, runs the loop
src/look.js             THE palette and the shared shader chunks (two-tone light, fog): make it yours here
src/terrain.js          heightmap mesh + heightAt(x, z), CPU and GPU agree exactly
src/ground.js           land cover painted into one canvas texture; tree-free mask
src/buildings.js        extruded footprints on level pads, roofs, 250 m chunks, one shared facade shader
src/trees.js            instanced trees: OSM points plus clustered scatter in woods and parks
src/sky.js              gradient sky dome sharing the fog's horizon colour
src/player.js           character, third-person camera, footprint collision, distance-driven step phase
src/landmarks/          hand-built landmarks: one file each, registered in index.js (see its README)
src/debug.js            window.toolkit: snap, step, bench, go, look, freeCam, info
src/geom.js             small 2D helpers (point in polygon, grid index, hash)
```

Coordinates everywhere are local metres: +x east, +z south, y up, origin at the centre of the bbox (y = 0 there).
`fetch_campus.py` holds the projection (`Proj`) if you need to place a real-world point.

## Checking your work (for you and for coding agents)

The page exposes `window.toolkit` (see `src/debug.js`):

```js
toolkit.go(40, -120); toolkit.look(Math.PI, -0.2);    // stand somewhere, face south
await toolkit.snap('library-front', 30)                // -> .snaps/library-front.png (via tools/serve.py)
toolkit.bench(60)                                      // { ms, p90, calls, triangles, px, glError }
toolkit.freeCam = { pos: [300, 200, 300], at: [0, 0, 0] }; await toolkit.snap('overview', 5); toolkit.freeCam = null;
toolkit.info                                           // buildings, chunks, trees, landmarks, triangle counts
```

A hidden or background tab throttles animation frames: `snap` and `step` render frames themselves. Compare every
snapshot with real photos of the same spot, fix the biggest three differences, and snapshot again.

## Restyle it

Everything visual comes from `src/look.js`:

- `palette`: wall, roof, trim, glass, ground cover, tree, sky and sun colours; sun angle; the shade multiplier;
  fog densities. Derive them from photos of your campus, not from these defaults.
- `LIGHT`: the two-tone lighting (lit = albedo x sun tint; shade = albedo x a cool multiplier, hue kept). Soften
  the terminator for watercolour, harden it for cel shading, push the shade blue for winter.
- `FOG`: distance and height fog toward the horizon colour. Every material ends with `fog()`.

Facade grammar (window size, rhythm, bands) is in the shader at the bottom of `src/buildings.js`; add window types
or per-building styles there through more vertex attributes, keeping one shared material. The page chrome in
`index.html` is deliberately plain: choose your own font, colours and panels.

## Add a landmark

Read `src/landmarks/README.md`, copy `src/landmarks/example.js`, and register your builder by the building's OSM id
in `src/landmarks/index.js`. For several landmarks at once, follow the campus-landmarks skill
(https://stanfordsimulator.com/landmarks): one agent per building, real ground-level photos first, snapshot and
iterate, review every result.

## Budgets

- Whole frame: about 10 ms at the spawn view on a recent laptop at device pixel ratio 2 (60 fps with headroom).
  The sample measures ~5 ms and a 1 km real campus ~3-4 ms on an Apple-silicon laptop at 2048x1536.
- Any single addition: at most ~0.5 ms. Measure with `toolkit.bench()` before and after.
- One landmark: at most 20k triangles and 3 draw calls, merged geometry, shared materials.
- Ordinary buildings: one draw call per 250 m chunk, never one per building. No new ShaderMaterial per object.
- Trees: instanced; one draw call per prototype per 250 m cell.

## Data, licences and attribution

- Code: MIT (see `LICENSE`).
- Map data: © OpenStreetMap contributors, under the Open Database License (ODbL),
  https://www.openstreetmap.org/copyright. Keep the visible credit on the page. A `data/<name>.json` you publish is
  a derived database and is also ODbL.
- Elevation: Open-Meteo Elevation API (https://open-meteo.com, CC BY 4.0), based on the Copernicus DEM GLO-90
  (© DLR e.V. / © Airbus Defence and Space GmbH, provided under COPERNICUS by the European Union and ESA). It is a
  90 m surface model: roofs and big tree stands can raise the ground a few metres. `fetch_campus.py` filters out
  small bumps; for real accuracy use a bare-earth DEM (USGS 3DEP in the US, national LiDAR elsewhere) and write it
  into `terrain.h` in the same grid layout.
- The sample (`data/sample.json`) is synthetic and depicts no real place.
- three.js is MIT licensed and loaded from unpkg at a pinned version; vendor it locally before you ship.
- Use photos and other people's 3D models only as visual reference. Do not import them.
- University names and logos can be trademarks. Keep your project clearly unofficial unless the university says
  otherwise.

## Make it yours

Do not ship this with the default look. The clay palette, the capsule character and the plain HTML are
placeholders so the starter renders; a campus simulator people love looks like *their* campus and feels like it
was made by its own students. Before you publish:

- Ask the people who know the place how it should look and feel, and set `look.js` from their words and from
  photos: wall and roof materials, the colour of the grass in the dry season, the light at golden hour.
- Build the handful of landmarks people recognise first.
- Give it its own name, title screen, font and UI, and one mechanic only your campus has.

The campus-simulator skill (https://stanfordsimulator.com/skill) walks a coding agent through all of this, step by
step. When it is live, add it to the world map of campus simulators at https://stanfordsimulator.com/world.

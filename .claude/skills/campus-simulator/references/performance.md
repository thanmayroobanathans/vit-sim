# Performance: budgets, structure, loading, measuring

A campus at 1:1 has thousands of buildings, tens of thousands of trees and kilometres of ground. It runs at 60 fps
in a browser only if structure and budgets are decided up front, and every change is measured.

## 1. Budgets

| Item | Budget |
|---|---|
| Whole frame, spawn view, High, recent laptop, dpr 2 | ~10 ms (60 fps with headroom) |
| One feature or change | at most ~0.5 ms; more needs an explicit decision |
| One landmark | at most ~20k triangles, at most 3 draw calls |
| Whole scene at spawn | on the order of 100-150 draw calls and 1-2 M triangles |
| Wire size, first load | a few MB (Stanford's built site is ~2.5 MB in ~20 requests) |
| Phone memory | textures and canvases under a few hundred MB, or iOS kills the tab |

Write these into the project's agent or contributor notes so every change is judged against them.

## 2. Draw calls: merge and instance

- **Buildings:** batch every ordinary building into spatial chunks (~250 m squares). One merged geometry and one
  draw call per chunk, with per-vertex attributes carrying the facade parameters. Chunks frustum-cull, and camera
  raycasts test only nearby chunks.
- **One facade shader** for all ordinary buildings. A new ShaderMaterial per building is the fastest way to lose
  the frame.
- **Landmarks:** merge each landmark's parts (`BufferGeometryUtils.mergeGeometries`) into 1-3 meshes, sharing a few
  gradient materials.
- **Repeats** (trees, benches, lamps, bikes, grass tufts, columns): `InstancedMesh`, one draw call per prototype.
- **Ground:** tile the terrain, then merge far tiles into blocks so each block is one draw call.
- **Shared uniforms:** keep palette, fog, sun and time in one uniform object referenced by every material, so a
  time-of-day change touches nothing per material.

## 3. Level of detail

- **Trees, three tiers:** full mesh near (within ~100-150 m), baked impostor mid (billboards rendered from ~8
  azimuths into an atlas, blending the two nearest views), one cheap blob far. Crossfade with interleaved-gradient
  noise dither, each tree in its own narrow slice of the band, so there is no visible ring. Re-pick tiers every
  ~25 m of travel, not every frame. Light all tiers with the same model so colours do not jump.
- **Buildings:** split chunks into coarse massing (always drawn) and small parts (drawn only near). Classify a
  triangle as small by its longest edge; keep small parts that pile up into real coverage (tiled paving).
- **Far terrain:** a coarse outer grid, with the part hidden under the detailed tiles removed.
- **Grass and props:** draw only within a radius scaled by the quality preset.
- **Shadows:** one orthographic sun shadow map laid over where the camera looks, moved in texel-sized steps to stop
  shimmer, faded toward its rim. Reuse the map while nothing that casts into it moved. Give the player a small
  separate map every frame so their shadow stays sharp. Trees can skip the main map and use a cheaper canopy-shade
  texture.

## 4. Shader cost

- No `sin()` hashes in hot fragment shaders. Read noise from a small texture (`texelFetch` on a 512x512 value
  lattice). At Stanford this was the single largest GPU cost before it was replaced.
- No PBR, environment maps or specular. The two-tone model is a handful of instructions.
- Keep full-resolution post passes to two or fewer; run glow at 1/8 and 1/16 resolution.
- Cap internal render resolution (pixels, not dpr): ~3.7 M px on High desktop, ~2 M on High phone.

## 5. Quality presets and Auto

| Preset | dpr | Max scene pixels | Shadow map | Shadow refresh | Post | Detail (grass, props, tree range) |
|---|---|---|---|---|---|---|
| Low | 1 (2 on phones) | ~1.0 M | 1024 | every 3rd frame | off | 0.45 |
| Medium | 2 | ~2.3 M | 2048 | every 2nd frame | on | 0.7 |
| High | 2 | ~3.7 M | 4096 | every frame | on | 1.0 |

Auto mode: start on High (Medium on phones), steer the render scale from measured frame times to hold ~60 fps, and
only step the preset down or up when resolution alone cannot. Remember the choice in localStorage.

## 6. Loading

- The loading bar and title markup live in `index.html` itself, styled inline, so they paint before any JS.
- Fetch data packs with streaming progress (bytes received over the manifest's total) and retries.
- Split the bar: data bytes fill ~70%, world building creeps to ~96%, the first rendered frame completes it and
  fades the curtain.
- Say what is happening: show errors on the loading screen (no WebGL 2, a failed fetch, an exception), and after
  ~12 s add a line that it is still building, especially on phones.
- Build the world in slices across frames where possible (yield to the browser) so the page stays responsive.
- Bake slow deterministic startup work into a data file keyed by an input hash (see data-pipeline.md).
- After the GPU has the geometry, drop large static attribute arrays from JS memory (keep what collision needs).

## 7. Measuring

Build a console bench from the start:

```js
// GPU-synced ms per frame over n frames, plus draw calls and triangles.
async function bench(n = 120) {
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  renderFrame(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);   // flush
  const t0 = performance.now();
  for (let i = 0; i < n; i++) renderFrame();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);                  // wait for the GPU
  const ms = (performance.now() - t0) / n;
  return { ms: +ms.toFixed(2), calls: renderer.info.render.calls, tris: renderer.info.render.triangles };
}
```

- Always bench the same view (the spawn view) on the same preset, before and after a change, and write both numbers
  into the change log.
- Other tabs, background agents and a hidden window all distort timings. Note the machine load; if numbers are
  noisy, say so instead of reporting them.
- Check `renderer.getContext().getError() === 0` and the console for errors after every load.
- Name scene layers so you can toggle groups (buildings, trees, grass, ground, post) from the console and see what
  each costs.
- Judge in real play conditions: fullscreen, real resolution, in motion, at several times of day. A still frame
  hides shimmer, popping and hitches.

## 8. Mobile

- Detect touch-first devices and use phone-sized presets (lower pixel caps, 2048 shadow map at most, half-size
  painted ground canvases, smaller impostor cells). Never allocate a 4096 shadow map on a phone, even briefly.
- Memory, not GPU time, is usually what kills a phone tab: four 4096x4096 canvases with mips is hundreds of MB.
- Handle `webglcontextlost`: show a "tap to reload" panel and start the reload on Low.
- Touch controls: a floating stick on the left half (deflection is pace, past the rim sprints), drag to look on the
  right, pinch to zoom, a few large buttons bottom right. Pointer Events with capture; no per-frame allocation.
- Portrait screens: widen the vertical FOV (55 -> ~75 deg) so the view across is still usable.
- Respect safe-area insets for every HUD element.
- Test in phone emulation and, before calling it done, on at least one real phone.

# Ship checklist

## Identity
- [ ] `DESIGN.md` exists and the build matches it: bounds, landmarks, palette, art direction, mechanic, devices.
- [ ] Own name, title screen, font, colours and UI. Nothing copied from Stanford Simulator (code, shaders, assets,
      data, name, layout).
- [ ] The signature mechanic works from the title screen to the end without a console.

## Place
- [ ] Each signature landmark compared side by side with real photos from the same viewpoint; the three biggest
      differences fixed.
- [ ] Spawn view recognisable to someone who studies there.
- [ ] Place-name banners and the minimap use real names from the data.
- [ ] Player cannot walk through buildings or fall through terrain anywhere they can reach.

## Look
- [ ] Shade keeps hue; no grey or purple walls; cast shadow darker than form shade.
- [ ] Every material fogs to the horizon colour; no popping or shimmer in motion.
- [ ] Checked at morning, noon, golden hour and night (if the game has a clock).
- [ ] No debug panels, tuning sliders or lab pages in the shipped build.

## Performance
- [ ] Spawn view on High at dpr 2: ~10 ms or better, numbers written down.
- [ ] Each landmark at most ~20k triangles and 3 draw calls.
- [ ] `renderer.getContext().getError() === 0` after load; no console errors.
- [ ] Phone: loads without the tab being killed, touch controls work, Auto quality holds a usable frame rate.
- [ ] First load a few MB; data packs gzip; assets content-hashed with long cache headers.

## Loading and failure
- [ ] The loading bar paints before JS and moves smoothly to the first frame.
- [ ] No WebGL 2, a failed fetch, or an exception shows a readable message, not a stuck bar.
- [ ] A lost WebGL context offers a reload.

## Legal and credits
- [ ] "(c) OpenStreetMap contributors" visible in game and in the README (ODbL).
- [ ] Elevation, LiDAR, animation clip and font sources credited per their licences.
- [ ] Clearly unofficial; no official seal; no imported third-party models, photos or map tiles.
- [ ] No secrets, keys or `.env` files in the repo or the build.

## Deploy
- [ ] Build script bundles, minifies, hashes, and fails if local-only code reaches `dist/`.
- [ ] A headless boot check starts the game and fails on console errors; it runs before every deploy.
- [ ] Live site opened and played after deploy, on desktop and phone.
- [ ] Rollback path known (redeploy the previous build or revert the commit).

## After launch
- [ ] Submitted to the world map at https://stanfordsimulator.com/world (the + button: university, link, creator
      name and @handle, campus location), with the user's go-ahead.

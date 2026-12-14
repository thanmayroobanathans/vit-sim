# PROGRESS

Source of truth between sessions (this VM's files don't persist). A fresh session continues from:
"Continue the VIT simulator from PROGRESS.md". Read `DESIGN.md` first, then this file top to bottom.

## Status (2026-12-14)

- **v0.1 shipped** (playable whole campus; see Phase log). Pushed to `main`. Live at
  https://thanmayroobanathans.github.io/vit-sim/ once the user enables Pages (Settings > Pages > Source: GitHub
  Actions, then re-run the "Deploy to GitHub Pages" workflow). This session can't read or change Pages settings.
- Part A done; Part B done (B5 via the OSM API, not Overpass, at the user's request). A3 and B7 run after v0.1.
- Next: graphify + automation recommender (suggestions listed below), then v0.2 Tier 1 landmarks, v0.3 bicycle +
  Class Dash, v0.4 rain, night lighting, High post effects, v0.5 generated assets and audio if keys work.
- The user allowed commit and push to `main` after each version without asking.
- Plan per the user (speed first): ship each version, push, then improve. Batch questions at the end of a version.

## Session setup a fresh cloud session must redo

The cloud environment "vit-sim" (personal) carries the network allowlist, `DO_NOT_TRACK=1` and the network secrets.
These are per-container and must be reinstalled in a new session unless the user added them on claude.ai:
- Plugin marketplaces: `anthropics/claude-plugins-official`, `thedotmack/claude-mem`, `DietrichGebert/ponytail`.
  Install `claude-code-setup@claude-plugins-official`, `claude-mem@thedotmack` (never `cmem-pro`), `ponytail@ponytail`.
  claude-mem then needs its launcher: run its `scripts/ensure-launcher.cjs` with `CLAUDE_PLUGIN_ROOT` set (or let the
  SessionStart hook do it), then `claude-mem start`.
- `uv tool install graphifyy`, `graphify install`, `uv tool install strix-agent`.
- Reference clones in /tmp (depth 1): matthewyuart/stanford-simulator, majidmanzarpour/threejs-game-skills,
  cloudai-x/threejs-skills, MengTo/Skills. Only needed to refresh skills or the toolkit.

## External services and keys

Keys are never in env vars here: the network proxy injects saved network secrets per host. Scripts that read a key
variable get a placeholder value (`proxy-injected`) for that command only.

| Service | Host the code calls | Secret saved? | State |
|---|---|---|---|
| Tripo (3d-generator) | `openapi.tripo3d.ai` (v3; script default) | **No** (form declined 2026-12-14) | **MISSING**: user to add a network secret for `openapi.tripo3d.ai` (Authorization: Bearer) |
| Tripo (v2 API) | `api.tripo3d.ai` | Yes | works (200 on balance check); not the host the skill script uses |
| ElevenLabs (audio-generator) | `api.elevenlabs.io` | Yes, but rejected | **MISSING**: 401 "Invalid API key"; user re-entering. Wait for "ElevenLabs fixed" |
| Gemini (image-generator, Strix, Graphify) | `generativelanguage.googleapis.com` | **No** | **MISSING**: user adding under vit-sim > Edit > Network secrets (header x-goog-api-key). Wait for "Gemini added", then run the 3 Gemini tests |

Gemini tests to run on "Gemini added" (report each as works / fails with the error; no workarounds):
1. `threejs-image-generator/scripts/generate_image.py` (google-genai SDK).
2. Strix with `LLM_API_KEY` (read Strix's README for the Gemini model setting).
3. Graphify's LLM extraction.

## Assets: MISSING until keys work (placeholders must be clearly temporary; never fake a generated asset)

- Gemini images: logo, title and menu art, icons, decals, sky plates, texture references.
- ElevenLabs audio: ambience by time of day, rain, footsteps per surface, bicycle bell, class bell, menu and Class
  Dash music, UI sounds.
- Tripo 3D: rigged player character (idle, walk, run, cycling), bicycle, generic props.

## Places to trace in OSM

From B5 (2026-12-14). Not in OSM, so not in the game until traced in the iD editor (https://www.openstreetmap.org/edit)
and re-fetched. Positions are never invented.
- Tier 1: **Dr. MGR Block** (admissions / Chancellor's office).
- Academic and admin: CBMR, A. L. Mudhaliar Block, Smriti building, Office of Students' Welfare.
- Auditoriums: Channa Reddy, Ambedkar, Kamaraj, Era Sezhiyan (inside MGB; name only, no interiors in v1).
- Men's hostels: MH N Annex.
- Ladies' hostels: LH C, D, E, F, RGT, GH Annex (and confirm the north A, B, G, H, J set is LH).
- Food: Food Street.
- Sports: throwball court, squash court, gym.
- Services: staff quarters.
- Open spaces: no named lawns in OSM (unnamed grass is drawn, just without a banner).
- Entrance plaza at the main gate: the gate and fountain are mapped; the plaza itself is not an area.

To re-fetch after tracing: `python3 tools/fetch_campus.py --name vit --source osmapi --bbox 12.9650,79.1500,12.9788,79.1704`
(one OSM API call), then update `data/vit-names.json` and the tables in DESIGN.md.

## Open problems

1. **Overpass unreachable.** `overpass-api.de` tunnel closes mid-TLS; the mirrors `overpass.kumi.systems`,
   `overpass.private.coffee`, `maps.mail.ru` are blocked by policy. Data now comes from the OSM API
   (`--source osmapi`), so this only matters if Overpass is wanted again.
2. **Open-Meteo elevation**: daily request limit hit (429). Terrain uses Copernicus GLO-30 instead (DESIGN.md, Terrain).
3. **Pages not enabled**: `gh api` can't reach the Pages settings path from this session. The user enables it.
4. **Wildcard hosts** (`*.openstreetmap.org`, `*.wikipedia.org`, `*.tripo3d.ai`) can only be added in the environment
   settings; exact hosts were added instead.
5. Docker daemon not running; `dockerd` is installed. Start it only for Part D (Strix).
6. Pages workflow pins `actions/checkout@v4`, `configure-pages@v5`, `upload-pages-artifact@v3`, `deploy-pages@v4`;
   newer majors not checked (`gh api` can't read `actions/*` from here).
7. The campus-simulator and campus-landmarks skills have no licence file of their own; the toolkit is MIT.
8. **Style colours are placeholders** (`data/vit-style.json`, `conf: placeholder`): no photo checked yet. v0.2's photo
   research sets real colours for Tier 1 and the archetypes.
9. **Men's-hostel names are inferred** from OSM block letters (`vit-names.json`, `src: inferred`); north A/B/G/H/J
   blocks assumed ladies' hostels; the main Food Court is a guess among three. Ask the user to confirm.
10. Player is a primitive placeholder (capsule and backpack) until the Tripo character (MISSING).
11. Frame times are unmeasured: this VM renders in software (SwiftShader). Real fps comes from the user's phone/tablet.
12. Inspector (`threejs-qa-release/scripts/inspect-threejs-canvas.mjs`) needs `@playwright/test` and `pngjs`: run it
    from a scratch folder with `pngjs` installed and a shim `@playwright/test` that re-exports the global
    `/opt/node22/lib/node_modules/playwright` (never `playwright install`).

## Graphify runs (graphify-out/ is gitignored; re-run `/graphify .` after each major phase)

- **After v0.1 (2026-12-14)**: 192 files (104 code, 81 docs, 7 images); `.graphifyignore` drops `vendor/` and
  `*.min.js` (three minified three.js copies otherwise made up 75% of the graph). 1,412 nodes, 2,439 edges,
  102 communities; doc/image extraction by 12 subagents, about 1.17M tokens. Health warning: 116 dangling-endpoint
  edges (cross-chunk references), 232 collapsed duplicate edges. Partly read: `3d-ultra-realistic-water/demo/index.html`
  (400 of 5,467 lines; mostly an inlined minified bundle), retried on `--update`.
  God nodes: `main()`, `TripoError`, `three`, `Game` (starter), `InputController`, `placeholder()`,
  `buildBuildings()`. Surprising links: DESIGN.md presets to the postprocessing skill's EffectComposer chain; the
  3-tier tree LOD to threejs-performance's InstancedMesh guidance; landmark budget to landmark rules.

## Automation recommender (A3, run by hand after v0.1; none applied, the user picks)

Followed `claude-code-setup:claude-automation-recommender` on this repo (plain ES modules, three.js r170 vendored, no
package.json, Python data tools, node:test + unittest, Playwright boot check, GitHub Actions Pages deploy). Its web
search step was skipped (no general web search host on the allowlist).
- **MCP: context7** for live three.js r170+ API docs (the brief says exact r160+ APIs, not guesses). Needs its host
  allowed in the vit-sim environment.
- **Skill: `phase-check`** (user-only): runs `node --test tests/*.test.mjs`, the Python tests, `node tools/check.mjs
  --spots` and the qa-release canvas inspector, then appends the numbers table to PROGRESS.md. It is this project's
  after-every-phase routine, done by hand five times so far.
- **Skill: `rebake`** (user-only): `fetch_campus.py --reuse-osm --dem data/dem/vit-glo30.json` plus refreshing the
  DESIGN.md place tables after the user traces places in iD.
- **Hook (PostToolUse on Edit/Write of `src/**` or `tests/**`)**: run `node --test tests/*.test.mjs` (under a second).
- **Hook (PreToolUse on Edit/Write/Bash)**: block writes to `vendor/three/**`, `data/raw/**`, `graphify-out/**` and
  `git add` of `graphify-out` or any `.env` (the brief's never-commit rules, enforced).
- **Subagent: `landmark-builder`** (`.claude/agents/`): one per Tier 1 building for v0.2, carrying campus-landmarks'
  budget (<= 20k triangles, <= 3 draw calls), the photo-only-as-reference rule and the snapshot loop.
- **Subagent: `visual-reviewer`**: compares a landmark snapshot against the viewed reference photo and lists the 3
  biggest differences (the campus-landmarks review step), so the main session only dispatches and accepts.
- Plugins: nothing new; the threejs-* skills already cover frontend and rendering.

## Decisions

- Skill routing per the user's brief: campus-simulator + campus-landmarks own the plan and win conflicts;
  threejs-game-director routes within a phase; ponytail governs how code is written, never feature or quality scope.
- MengTo skills chosen for "sky, light, water, weather, buildings" (no folders use those exact words):
  sky `3d-sky-background`; light `3d-sky-rays`, `light-shallow-focus-groves`; water `3d-harbour-water`,
  `3d-ultra-realistic-water`; weather `3d-four-seasons`, `ride-particles-and-clouds`, `3d-falling-leaves`;
  buildings `3d-modular-buildings`.
- Each copied MIT skill folder carries its source repo's LICENSE.
- Ultra/High add PBR, reflections and wet sheen at the user's request, though campus-simulator's look recipe says no
  PBR; the two-tone recipe is the base and the whole of Low.
- Scope change (2026-12-14): the PLACES list in DESIGN.md (Tier 1 heroes, Tier 2 every named place, Tier 3 automatic
  OSM discovery) replaces the original 9 landmarks. Class Dash routes between any academic blocks.

## Phase log

(Each phase appends: what was done, skills used, scorecard scores, perf numbers, what's next, open problems, and
1-3 spots to check on a phone as URL parameters.)

### v0.1: playable whole campus (2026-12-14)

**Done**
- Data: `tools/fetch_campus.py --source osmapi` (OSM API map call, 4-tile split on HTTP 400, generic UA, raw saved to
  gitignored `data/raw/`, `--reuse-osm` to re-bake offline), `--dem` (Copernicus GLO-30 via `tools/dem_crop.py`),
  named places export. `data/vit.json`: 309 buildings (76 named, 32 with levels), 430 paths, 88 areas, 181 mapped
  trees, 170 named features; terrain 64x64, -8.6 to 23.3 m.
- Official names by OSM id (`data/vit-names.json`, 44 entries), archetype style table (`data/vit-style.json`,
  placeholder colours), `src/style.js` archetype rules (hostel, mess, shop, utility, sports, academic, admin).
- Look: DESIGN.md palette in `src/look.js`; time of day (`src/tod.js`: real sun path at 12.97 N, keyframes for night,
  dawn, noon, golden hour, sunset, dusk; moon light at night); facade shader with lit windows at night; fog.
- Trees: instanced, 250 m cells, **3-tier LOD** (near, mid, lone crown) sharing one instance buffer per cell.
- Player: third-person walker with run and jump; phone touch (floating stick, drag to look, run past the rim, map
  and jump buttons).
- Places (`src/places.js`): banner on entering any named place; namesakes close together merge (one Food Court
  entry), far apart ones get a compass hint. Minimap (rotating, 220 m) and full map with search, pan, pinch,
  tap-to-fast-travel; labels never overlap. Fast travel to a building lands outside it, facing it.
- Title screen ("Before the Bell", provisional), "Not affiliated with VIT", OSM credit; settings (quality Auto, Low,
  High; time cycle or fixed); credits (OSM, GLO-30, toolkit, three.js; generated assets: none yet).
- Quality: Low (no AA, DPR <= 1.25, 1 MP cap, trees to 700 m), High (AA, DPR <= 2, 3.7 MP, trees to 1600 m), Auto
  (touch boots Low; render scale steers to the frame-time target).
- URL params: `?at=<place slug or x,z>`, `?time=noon|golden|dusk|night|<hour>`, `?q=auto|low|high`, `?play` (skip
  title), `?debug`.

**Skills used**: campus-simulator (pipeline, look, budgets), threejs-game-director (routing), threejs-gameplay-systems
(walker, camera), threejs-game-ui-designer (HUD, map, touch, safe areas), threejs-aaa-graphics-builder (scorecard),
threejs-performance (tree LOD, instancing), threejs-debug-profiler, threejs-qa-release (canvas inspector), ponytail.

**Checks**
- `node --test tests/*.test.mjs`: 7 pass. `python3 -m unittest tools/test_fetch_campus.py`: 4 OK.
- `node tools/check.mjs --spots` (boot check, no console/page/network errors incl. favicon): 6 runs OK.
- Canvas inspector at SJT, golden hour, `q=auto`: desktop PASS (entropy 4.08, edges 0.185, contrast 115.7, dominant
  0.26); mobile PASS (entropy 3.94, edges 0.191, contrast 121.5, dominant 0.32). Software GPU: fps invalid.

**debug-profiler numbers** (renderer.info, software WebGL; counts are valid, times are not)

| View | Preset | Draw calls | Triangles |
|---|---|---|---|
| Main gate, desktop, golden | High | 11 | 137k |
| SJT, phone, noon | Low | 17 | 208k |
| SJT, inspector desktop / mobile | Auto | 28 / 21 | 359k / 240k |
| Title flyover (whole campus) | Low | 47 | 348k (was 870k before tree LOD) |
| MH K, phone, night | Low | 24 | 369k (was 547k) |
| TT, desktop, dusk | High | 37 | 392k (was 1.18M) |

Whole world: 40 building chunk draws (17.4k triangles total), 7,279 trees, 163 places, 1 texture. Inspector
budgets (desktop 300 calls / 750k tris, mobile 150 / 300k): all within.

**Scorecard** (aaa-graphics-builder; first capture, so no "before"): Art direction 1 (palette and light carry it;
forms are generic extrusions) · Hero 1 (primitive placeholder) · Obstacles 1 (buildings read as blocks, no landmark
silhouettes yet) · Interactables 1 (banners and map work; no in-world signage) · World 1 (real layout and trees, but
repeated blocks, no props) · Materials 1 (facade shader only) · Lighting 1 (two-tone, fog, time of day; no shadows
beyond the toolkit's, no grading) · VFX 0 (none, by v0.1 scope) · UI 2 (genre HUD, minimap, searchable map, safe
areas, touch) · Performance evidence 2 (renderer counts, budgets, inspector). **Average 1.1.** Automatic failure
still standing: primitive hero. Fixes: v0.2 landmarks (World, Obstacles, Art direction), v0.4 post and rain
(Lighting, VFX), v0.5 Tripo hero (Hero).

**Phone spots**
- `https://thanmayroobanathans.github.io/vit-sim/?play&at=main-gate-fountain&time=golden`
- `https://thanmayroobanathans.github.io/vit-sim/?play&at=sjt&time=noon`
- `https://thanmayroobanathans.github.io/vit-sim/?play&at=mh-k&time=night`

**Next**: graphify, automation recommender, then v0.2 Tier 1 landmarks.


# DESIGN

Working name: **VIT Vellore Simulator** (see "Name" below for proposals). Not affiliated with VIT.

Every phase checks against this file. Sources and decisions are logged in `PROGRESS.md`.

## Step 0 answers (the user's words, verbatim)

1. Campus: VIT Vellore, Tamil Nadu, India.
2. Landmarks, most important first: SJT, TT, MB, SMV, GDN, PRP, Anna Auditorium, main gate, Men's hostel P block.
   *(Replaced on 2026-12-14 by the full **PLACES** list below, at the user's request.)*
3. Look and feel: stylised but cinematic, with the mood of GTA 6 rather than its detail. Warm Tamil Nadu sun, dusty dry-season grass, lots of trees, golden hour glow on the buildings, monsoon rain, campus at night with lit windows and street lamps.
4. What players do: walk, run, ride a bicycle, explore the academic blocks and hostels, find classes.
5. Only VIT has: Class Dash, a timed run between SMV, TT, MB and GDN before the bell.
   *(Extended on 2026-12-14: Class Dash gets random routes between any academic blocks, not only SMV, TT, MB and GDN.)*
6. Phones: YES, and phones are the priority. Most players will be on mid-range Android.
7. Host: GitHub Pages, from this repo.

## Reading of the look (my interpretation; to be checked in engine at noon, golden hour, dusk, night and in rain)

**Mood.** Cinematic, sun-soaked South Indian campus: hot white-gold noon with short, hard shadows (Vellore is at
~12.97 N, so the noon sun is nearly overhead most of the year), a long amber golden hour that is the "hero" hour,
a violet-orange dusk, and nights carried by warm windows and sodium street lamps against deep blue. Monsoon is the
second hero state: low grey-green sky, wet dark roads with lamp reflections, puddles, rain streaks. "GTA 6 mood, not
detail" = strong colour grading, haze and bloom, saturated skies, glossy wet streets; geometry stays clean and
stylised.

**Light.**
- One sun from the real solar position for Vellore's latitude and a date. Noon: high, white-gold, short shadows.
  Golden hour: low, amber, long shadows raking across facades.
- Shade keeps hue (campus-simulator rule): cool blue-violet by day, warmer at golden hour, deep blue at night.
- Dusty warm haze near the horizon by day; heavier, greyer haze in rain; thin blue haze at night.
- Night: warm emissive windows, sodium/LED street lamps with pools of light, moths and fireflies at lamps.

**Palette (starting values; building finishes come from photo research into the style table, not from here).**

| Use | Hex | Notes |
|---|---|---|
| Noon sun tint | `#FFF1D6` | warm white |
| Golden-hour sun | `#FFB35C` | the hero light |
| Noon sky zenith / mid | `#3F86D1` / `#7FB2E0` | saturated, cinematic |
| Noon horizon haze | `#E9DCC0` | dusty warm haze, also fog colour |
| Golden-hour sky top / horizon | `#6C8BBF` / `#F4B26A` | |
| Dusk sky top / horizon | `#2E3A6B` / `#E57E5C` | violet to coral |
| Night sky top / horizon | `#0B1430` / `#1F2C57` | never black |
| Monsoon sky / horizon | `#7F8C93` / `#AEB7B2` | grey-green, low contrast |
| Day shade multiplier | `#7385A8` (≈0.45, 0.52, 0.66) | hue-keeping shade |
| Dry-season grass base / dry tips | `#9C9A55` / `#C8B574` | dusty, not lush |
| Dust / bare earth patches | `#C29A6B` | to verify against photos (Vellore soils are reddish) |
| Foliage deep / mid / light | `#3F5A28` / `#647F35` / `#9AAE52` | many trees; per-tree jitter |
| Flowering accent (if photos confirm) | `#D9452B` | e.g. gulmohar; only if seen on campus |
| Asphalt dry / wet | `#5B5853` / `#2F3034` | wet adds reflections |
| Concrete walk | `#BFB4A2` | |
| Window glow (night) | `#FFC67A` | |
| Sodium lamp / white LED | `#FFAF45` / `#FFE6BC` | |
| UI accent (own, not VIT's) | `#FF7A2F` | marigold orange; Class Dash and HUD highlights |

## Graphics presets (user's requirements)

- **Ultra/High:** cascaded sun shadows, bloom, ambient occlusion, AgX tone mapping, colour-grading LUT, light
  shafts, haze, wet reflective roads and puddles, depth of field on the title flyover, reflections where affordable.
- **Medium:** shadows, bloom, tone mapping.
- **Low (phones):** two-tone lighting, fog, reduced render scale, impostor trees, simplified rain.
- **Auto:** picks and steers from measured frame times.
- Time of day: noon, golden hour, dusk, night; dynamic rain.
- Conflict note: campus-simulator's look recipe says "no PBR, environment maps or specular". The user explicitly asked
  for PBR material libraries, reflections and wet sheen on Ultra/High, so those presets add them; the two-tone recipe
  is the base and the whole of Low. Logged as a decision in PROGRESS.md.

## Budgets

- Each landmark: at most 20k triangles and 3 draw calls.
- Ordinary buildings: 250 m chunks, one shared facade shader, one draw call per chunk.
- Trees: instanced, 3-tier LOD (mesh, impostor, blob).
- Low must hold 30+ fps on a mid-range Android phone; High targets 60 fps on a tablet.
- Heavy effects scale by preset rather than being cut.

## Bounds and origin

Pending B5 (OpenStreetMap lookup). Starting point given by the user: around 12.969, 79.156. The confirmed centre, bbox
and origin go here once resolved from OSM, for the user to confirm.

## Terrain

- India has no open LiDAR. v1 uses the toolkit's elevation: Open-Meteo's API (Copernicus DEM GLO-90), filtered to
  remove roof and canopy bumps, re-zeroed at the origin. Ground under each building is flattened to a level pad.
- Planned swap, for better detail: **CartoDEM 30 m** (ISRO/NRSC, via the Bhuvan portal, free registration; check its
  licence before shipping) or **Copernicus GLO-30** (global 30 m, free; requires its attribution line). Both are surface
  models in places, so keep the morphological ground filter. Steps: download the tile covering 12.95-12.99 N,
  79.14-79.17 E; convert to lat/lon if needed; resample to the bake grid; replace `elevation_grid` in
  `tools/fetch_campus.py` with a reader for the local file; credit the source in the credits screen.

## Name

Not "X Simulator" in Stanford's typography; no VIT logo or trademark in the title. Proposals:
1. **Before the Bell**: ties straight to Class Dash and to every student's morning.
2. **Katpadi Hours**: the campus's neighbourhood, and the time-of-day cycle.
3. **Hexagon Days**: after SMV's nickname; a campus in-joke, not a trademark.

## PLACES

Replaces the landmark list in Step 0 answer 2. Resolve every name against OpenStreetMap first, without guessing.
Any name that can't be placed goes in `PROGRESS.md` under "Places to trace in OSM". Never invent a footprint or a
position.

### Tier 1: hero landmarks
Full campus-landmarks workflow, photo-matched, in this order:
SJT (Silver Jubilee Tower), TT (Technology Tower), MB (Main Building), SMV (Sir M. Visvesvaraya Block, "Hexagon"),
GDN (G.D. Naidu Block), PRP (Pearl Research Park), MGB (Mahatma Gandhi Block), Anna Auditorium, Periyar EVR Central
Library, Dr. MGR Block (admissions / Chancellor's office), main gate and entrance plaza, main Food Court, Men's hostel
P block (Sardar Patel), VIT stadium.

### Tier 2: every other named place
Correct footprint, height, style-table colours and roof, signage with its name, name banner on entry, an entry in the
full-map search list, a fast-travel point.
- Academic and admin: CDMM, CBMR, CTS building, A. L. Mudhaliar Block, Smriti building, Office of Students' Welfare,
  and any other block OSM names.
- Auditoriums: Channa Reddy, Ambedkar, Kamaraj, Era Sezhiyan (in Gandhi block).
- Men's hostels (block, official name): MH A Albert Einstein; MH B Swami Vivekananda; MH B Annex; MH C Rabindranath
  Tagore; MH D Nelson Mandela; MH D Annex; MH E Sir C.V. Raman; MH F Ramanujam; MH G Socrates; MH H; MH J John F
  Kennedy; MH K Dr. Sarvepalli Radhakrishnan; MH L Netaji Subhas Chandra Bose; MH M Quaid-e-Millat Muhammed Ismail;
  MH M Annex; MH N Charles Darwin; MH N Annex; MH P Sardar Patel; MH Q Vajpayee; MH R Muthamizh Arignar Kalaignar M.
  Karunanidhi; MH S Abdul Kalam; MH T Jagadish Chandra Bose.
- Ladies' hostels: LH A, B, C, D, E, F, G, H, J, RGT, GH Annex. Exterior and name only; no interiors.
- Food: every food court, canteen and mess building, Food Street, D-Annexe, plus any café, juice shop or snack stall
  OSM names on campus.
- Sports: SJT ground, basketball, volleyball, tennis, throwball and squash courts, swimming pool, gym, and every pitch
  or court OSM has.
- Services: Health Centre, bank and ATMs, book store, main guest house, parking areas, staff quarters, the subway,
  every gate (including the 3A gate if OSM has it).
- Open spaces: every lawn, garden, plaza, fountain and statue OSM names.

### Tier 3: automatic discovery
- After B5, query every named OSM feature inside the campus bounds (name or ref tag on buildings, amenity, leisure,
  shop, tourism, historic, man_made, highway=pedestrian, landuse=grass, gates).
- Add each one not already listed above to Tier 2 automatically, and log the full list with OSM ids here.
- Unnamed buildings get archetype styling (academic, hostel, mess, admin, utility).

### Rules for the bigger scope
- Tier 1 gets up to 8 parallel landmark subagents, photo review and the triangle budgets. Tier 2 uses the style
  table and the shared facade shader (one draw call per 250 m chunk), so the whole campus stays phone-friendly.
- Name banners and the minimap use the official names above. The full map gets a searchable place list and
  tap-to-fast-travel.
- Class Dash gets random routes between any academic blocks, not only SMV, TT, MB and GDN.
- Interiors: none in v1, except what Tier 1 photos show through open arcades and entrances.
- Re-run /graphify after Tier 2 is done.

### Resolution against OSM
Pending B5 (blocked: no reachable Overpass server; see PROGRESS.md). Each name gets: OSM id, OSM name, position in
local metres, height source, or "not found".

### Tier 3 discovered places (with OSM ids)
Pending B5.

## Credits (for the credits screen)

- Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright).
- Elevation: Open-Meteo (CC BY 4.0), Copernicus DEM GLO-90 (until the planned swap).
- Campus toolkit (MIT) from Stanford Simulator contributors.
- Generator tools, when used: Tripo (3D), ElevenLabs (audio), Google Gemini (images).

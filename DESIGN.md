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

- Campus: OSM relation `r15931944` "Vellore Institute of Technology" (two outline parts), found via Nominatim.
- Outline bbox: 12.9664-12.9775 N, 79.1514-79.1690 E (~1.9 x 1.2 km). Data bbox (outline + ~150 m):
  south 12.9650, west 79.1500, north 12.9788, east 79.1704.
- Origin (0, 0, 0): bbox centre, 12.9719 N, 79.1602 E (between SMV and SJT). To confirm: a courtyard origin
  would be nicer for debugging, but the toolkit fixes the origin at the bbox centre.

## Terrain

- India has no open LiDAR. **In use: Copernicus DEM GLO-30** (30 m), tile `Copernicus_DSM_COG_10_N12_00_E079_00_DEM`
  from AWS Open Data (`copernicus-dem-30m.s3.amazonaws.com`), cropped by `tools/dem_crop.py` to
  `data/dem/vit-glo30.json` and read by `fetch_campus.py --dem`. The toolkit's morphological ground filter still runs
  (GLO-30 is a surface model: it would otherwise keep roof and canopy bumps), the result is re-zeroed at the origin,
  and the ground under each building is flattened to a level pad.
- Why not the toolkit default: Open-Meteo's elevation API (GLO-90) hit its daily request limit on 2026-12-14.
- Possible upgrade: **CartoDEM 30 m** (ISRO/NRSC, Bhuvan portal, free registration; check its licence before
  shipping). Same steps: crop to 12.965-12.979 N, 79.150-79.171 E, write the same JSON, re-bake with `--dem`.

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

### Resolution against OSM (B5, 2026-12-14)

Data: one OSM API map call, bbox 12.9650,79.1500,12.9788,79.1704 (campus relation `r15931944` "Vellore Institute of
Technology", outline bbox 12.9664-12.9775 N, 79.1514-79.1690 E, plus ~150 m). Origin (0, 0) = bbox centre
12.9719 N, 79.1602 E; +x east, +z south, metres. 309 buildings (76 named, 32 with `building:levels`), 430 paths,
88 areas, 181 mapped trees, 170 named features (7 outside the campus outline). Elevation: Copernicus GLO-30 (see Terrain).

Confidence: **found** = the OSM name matches; **inferred** = matched by block letter and cluster, needs your
confirmation; **not found** = nothing in OSM, listed in PROGRESS.md "Places to trace in OSM".

**Tier 1**

| Place | Status | OSM | OSM name | x, z |
|---|---|---|---|---|
| SJT | found | `r20995799` | Silver Jubilee Tower | 402, 104 |
| TT | found | `r21134208` | Technology Tower | -72, 143 |
| MB | found | `r14938176` | Main Building | -470, 294 |
| SMV | found | `r20827200` | Sir M Visvesvaraya Block | -268, 295 |
| GDN | found | `r20994538` | G.D Naidu Block | -582, 213 |
| PRP | found | `w1542862452` | Perl Research Park (sic) | 659, 71 |
| MGB | found | `w741165347` | Mahatma Gandhi Block (MGB) | 839, -19 |
| Anna Auditorium | found | `w1548342976` | Anna Auditorium | -491, 216 |
| Periyar EVR Central Library | found | `w93175156` | EV Periyar Library | -363, 284 |
| Dr. MGR Block | **not found** | | | |
| Main gate and entrance plaza | found (gate); plaza not mapped as its own area | `w1555145366`, fountain `n1619807763` | Main Gate UNI Entrance; Main Gate Fountain | -490, 392 |
| Main Food Court | found, **confirm "main"** | `w556538991`, `w556538992`, `w556538993` | three buildings all named "Food Court" | -130, 200 |
| MH P (Sardar Patel) | inferred (only "P Block" in OSM, in the men's-hostel cluster) | `w1539926098` | P Block (ref P) | 438, -224 |
| VIT stadium | inferred (the only stadium on campus) | `w741164862`, track `w149739849` | Outdoor Stadium; Running Track | -14, -450 |

**Tier 2**

| Group | Found | Not found |
|---|---|---|
| Academic and admin | CDMM `w370764917` (CDMM Building); CTS `w93127404` (VIT Univ Estates Office & CTS) | CBMR, A. L. Mudhaliar Block, Smriti building, Office of Students' Welfare |
| Auditoriums | | Channa Reddy, Ambedkar, Kamaraj, Era Sezhiyan |
| Men's hostels (inferred: OSM names are "X Block"; all in the cluster with the Men's Hostel Indoor Stadium and the MH courts and pool) | A `r21239227`, B `w1117413508`, B Annex `w741164860`, C `r21239226`, D `r21358623`, D Annex `w556539018`, E `r21358622`, F `w556539007`, G `r21358621`, H `w556538998`, J `w556538997`, K `r21136438`, L `r21136436`, M `r21109571`, M Annex `w1540238549`, N `r21109570`, P `w1539926098`, Q `r21111598`, R `r21116787`, S `w1432256652`, T `w1432256651` | N Annex |
| Ladies' hostels | **unconfirmed**: a second set of A `r20992887`, B `w370766286`, G `w1095528323`, H `w1095528324`, J `w1557664366` stands in the north (near Kalpana Chawla Ground and the Guest House); they keep their OSM names until you confirm they are LH | C, D, E, F (unless they are the north set's missing letters), RGT, GH Annex |
| Food | Food Court x3; DC Bakery `w556538990`; Foodys `w93175238`; Amul `w1548342974`; Apples Fruit Zone `w1548342971`; Nescafe (`w1593355655`, `n14180868739`, kiosk `n11869255665`, vending `n2538159921`); Food Park `n1619805362`; Food Mall `n14074817512`; Foodcry `n14165652590`; Liv Cafeteria `n14048216930`; Sri Sabari Caterers `n14091407083`; PR Caterers `n14023423027` and Special Mess `n14040669645`; Darling `n14040669644` and SPL Mess `n14023423026`; One Food World `w1550345554`; Quick Bites `w1543127073`; Street Bites `n12192834701`; Chillout Plaza `w1277831744`; Canteen `n1079605259`; Lassi cream `n6986600356`; Wraps and Fries `n6986623547`; Just Bake `n14023756609` | Food Street. "D-Annexe" exists only as the hostel block `w556539018` (tagged dormitory); no separate food place |
| Sports | SJT Ground `w1261330130`; basketball: Anna Audi 1 `w93127677`, Anna Audi 2 `w93126717`, MH `w556538994`, TT `w93124879`; volleyball: Anna Audi `w93127261`, MH `w1259735184`, TT `w570750840`; tennis: Anna Audi `w93126631`, MH `w556538995`; MH Swimming Pool `w93129218`; Men's Hostel Indoor Stadium `w669208236`; VIT Women's Indoor Sports Room `w265902945` | throwball court, squash court, gym |
| Services | Health Centre `w370765052`; Indian Bank (bank `n1064555883`, building `w1544710223`); ATMs: HDFC `n1619807760`, Indian Bank `n11869243769`, `n14085251613`, `n14092597253`; Balaji Book Stores `w149736856`; VIT Guest House `r21227412`; parking: Woodys `w556539032` plus unnamed parking areas; subways: Subway `w317963387`, Souvenier Subway `w149738019`, `w1452293368`, TT Subway `w412268150`, `w733511591`; gates: 3A Gate `w1530184785`, gate ref 6 `n1064555883`, gate ref 11 `n10946016486`, Main Gate | staff quarters |
| Open spaces | TT Fountain Garden `r21134207`; Greenos `w198033931`; Kalpana Chawla Ground `w570870179`; VIT Lake `w149737160`; Main Gate Fountain `n1619807763`; Tiruvallur Statue `n11711551921` | no named lawns in OSM |

### Tier 3 discovered places (with OSM ids)

Every named feature inside the campus outline with no entry in `data/vit-names.json` (so some Tier 2 places above
appear here too). All are in the game's banners and map search under their OSM names. (126 features; the 7 outside the outline are hidden.)

| OSM id | Name | Kind | x, z |
|---|---|---|---|
| `n1619807760` | HDFC Bank | amenity=atm | -544, 238 |
| `n11869243769` | Indian Bank | amenity=atm | 433, -141 |
| `n14085251613` | Indian Bank | amenity=atm | -129, -58 |
| `n14092597253` | Indian Bank | amenity=atm | -474, 212 |
| `n1064558843` | Indian Bank | amenity=bank | -635, 217 |
| `n6986600356` | Lassi cream | amenity=cafe | -460, 443 |
| `n14180868739` | Nescafe | amenity=cafe | -222, -183 |
| `n6986623547` | Wraps and Fries | amenity=cafe | -468, 441 |
| `n14068562833` | Karthick Driving School | amenity=driving_school | -117, -31 |
| `n14040669644` | Darling | amenity=fast_food | 441, -164 |
| `n14023423026` | Darling SPL Mess | amenity=fast_food | 440, -185 |
| `n14074817512` | Food Mall | amenity=fast_food | 219, -70 |
| `n1619805362` | Food Park | amenity=fast_food | -239, -30 |
| `n14165652590` | Foodcry | amenity=fast_food | 198, -66 |
| `n14048216930` | Liv Cafeteria | amenity=fast_food | 624, 130 |
| `n14023423027` | PR Caterers | amenity=fast_food | 446, -286 |
| `n14040669645` | PR Caterers Special Mess | amenity=fast_food | 450, -260 |
| `n14091407083` | Sri Sabari Caterers | amenity=fast_food | 630, 100 |
| `n1619807763` | Main Gate Fountain | amenity=fountain | -463, 359 |
| `w556539032` | Woodys | amenity=parking | -291, 205 |
| `n14070559047` | Saravana Medical | amenity=pharmacy | 75, 70 |
| `n14074817511` | Saravana Pharmacy | amenity=pharmacy | -202, -104 |
| `n6986622734` | Professional Couriers | amenity=post_office | -466, 444 |
| `n14095290923` | Automative Research Center | amenity=research_institute | -548, 244 |
| `n1079605259` | Canteen | amenity=restaurant | -623, 151 |
| `r15931944` | Vellore Institute of Technology | amenity=university | 145, 163 |
| `n2538159921` | Nescafe | amenity=vending_machine | 331, 55 |
| `n1064555883` | ref 6 | barrier=gate | -399, 43 |
| `n10946016486` | ref 11 | barrier=gate | 400, 607 |
| `w1558831284` | Ruby Tower | building=construction | 521, 76 |
| `r20992887` | A Block | building=dormitory | -215, 396 |
| `w370766286` | B Block | building=dormitory | -224, 438 |
| `r21145439` | Ida Scudder Block | building=dormitory | 199, 103 |
| `r21161419` | Jhansi Rani Block | building=dormitory | 118, 82 |
| `r21161420` | Mother Teresa Block | building=dormitory | 50, 93 |
| `r21145440` | Suu Kyi Block | building=dormitory | 285, 92 |
| `w1540383299` | R Block WTP HNS & Fire Pump Room | building=industrial | 400, -297 |
| `n11869255665` | Nescafe | building=kiosk | 200, -86 |
| `w1543127073` | Quick Bites | building=kiosk | 402, -112 |
| `w1543127074` | Srinivasan General Stores | building=kiosk | 470, -153 |
| `n12192834701` | Street Bites | building=kiosk | 425, -327 |
| `w149736856` | Balaji Book Stores | building=retail | 1, 87 |
| `w1550345554` | One Food World | building=retail | -356, -81 |
| `w1572005880` | convinience store | building=shophouse | -90, 389 |
| `w669208236` | Men's Hostel Indoor Stadium | building=sports_centre | -116, -22 |
| `w265902945` | VIT Women's Indoor Sports Room | building=sports_centre | 45, 142 |
| `w1530184785` | 3A Gate | building=yes | -182, 472 |
| `w1548342974` | Amul | building=yes | -230, 276 |
| `w1548342971` | Apples Fruit Zone | building=yes | -314, 259 |
| `w93175045` | CS Hall | building=yes | -491, 191 |
| `w1277831744` | Chillout Plaza | building=yes | 484, -183 |
| `w1259736225` | Chota Dhobi Laundry Services | building=yes | -150, -32 |
| `w556538990` | DC Bakery | building=yes | -142, 202 |
| `w93175238` | Foodys | building=yes | -202, 322 |
| `w1095528323` | G Block | building=yes | -57, 427 |
| `w1095528324` | H Block | building=yes | -77, 475 |
| `w370765052` | Health Centre | building=yes | -601, 260 |
| `w1544710223` | Indian Bank | building=yes | 327, 47 |
| `w1557664366` | J Block | building=yes | -112, 415 |
| `w1593355655` | Nescafe | building=yes | -371, 241 |
| `w1117411991` | Office of the Assistant Divisional Engineer | building=yes | -433, 449 |
| `w1095528304` | Paras Mahal | building=yes | 360, 562 |
| `w1543934177` | Pre-Clinical Research Laboratory | building=yes | 757, 118 |
| `w1548342973` | Samsung | building=yes | -224, 290 |
| `w1432256650` | TT Annexe | building=yes | -0, 114 |
| `w1095528305` | VIT Agri Clinic | building=yes | 213, 572 |
| `r21227412` | VIT Guest House | building=yes | -145, 455 |
| `w1557664104` | convinience store | building=yes | -90, 389 |
| `n14045709803` | ref C1 | entrance=main | 662, 91 |
| `n14045709808` | ref A1 | entrance=secondary | 679, -6 |
| `n14045709809` | ref E1 | entrance=secondary | 625, 17 |
| `n14048637722` | ref E2 | entrance=secondary | 583, 20 |
| `n14082441202` | ref C2 | entrance=secondary | 705, 87 |
| `n14082441203` | ref C3 | entrance=secondary | 621, 98 |
| `w1557796386` | Hostel Road | highway=footway | -109, 466 |
| `w149738019` | Souvenier Subway | highway=footway | -394, 129 |
| `w1452293368` | Souvenier Subway | highway=footway | -177, 99 |
| `w317963387` | Subway | highway=footway | -358, 91 |
| `w412268150` | TT Subway | highway=footway | 18, 48 |
| `w733511591` | TT Subway | highway=footway | 20, -39 |
| `w1557664105` | hostel road | highway=footway | -81, 394 |
| `w1557556404` | Hostel Road | highway=pedestrian | -74, 436 |
| `w1557556994` | Hostel Road | highway=pedestrian | -95, 426 |
| `w1557556402` | Hostel road | highway=pedestrian | -102, 452 |
| `w1549529399` | hostel road | highway=pedestrian | -69, 457 |
| `w1261330130` | SJT Ground | landuse=recreation_ground | 339, 252 |
| `r21134207` | TT Fountain Garden | leisure=garden | -93, 110 |
| `w198033931` | Greenos | leisure=park | -192, 275 |
| `w570870179` | Kalpana Chawla Ground | leisure=park | -392, 385 |
| `w93127677` | Anna Audi Basketball Court 1 | leisure=pitch | -431, 213 |
| `w93126717` | Anna Audi Basketball Court 2 | leisure=pitch | -460, 161 |
| `w93126631` | Anna Audi Tennis Court | leisure=pitch | -413, 156 |
| `w93127261` | Anna Audi Volleyball Court | leisure=pitch | -498, 158 |
| `w556538994` | MH Basketball Court | leisure=pitch | -302, 16 |
| `w556538995` | MH Tennis Courts | leisure=pitch | -259, 22 |
| `w1259735184` | MH Volleyball Court | leisure=pitch | -334, 14 |
| `w93124879` | TT Basketball Court | leisure=pitch | -189, 167 |
| `w570750840` | TT Volleyball Court | leisure=pitch | -190, 208 |
| `w93129218` | MH Swimming Pool | leisure=swimming_pool | 71, -288 |
| `w149739849` | Running Track | leisure=track | 55, -445 |
| `n14038688221` | Hydro Pneumatic System | man_made=pump | 395, -267 |
| `w1548815392` | 3MLD Sewage Treatment Plant | man_made=wastewater_plant | 724, 324 |
| `w570750844` | Sewage Treatment Plant 4 | man_made=wastewater_plant | -55, -16 |
| `w1548342978` | Sewage Treatment Plant 5 | man_made=wastewater_plant | -6, -18 |
| `w1544026582` | Sewage Treatment Plant 6 | man_made=wastewater_plant | 40, -19 |
| `w149737160` | VIT Lake | natural=water | 36, 239 |
| `n14095290922` | NSS Office | office=association | -547, 220 |
| `n956394098` | Enzo | shop=convenience | -144, -62 |
| `n14180868720` | RG Mart | shop=convenience | -228, -176 |
| `n1064537779` | Sanjay Shop (Benzo) | shop=convenience | -100, -94 |
| `n14063639961` | Ganga Xerox | shop=copyshop | 694, -18 |
| `n14074817510` | Ganga Xerox | shop=copyshop | -546, 204 |
| `n14023416634` | Little Shop | shop=copyshop | -547, 230 |
| `n6986623051` | Master Xerox Printouts | shop=copyshop | -465, 442 |
| `n14085251612` | PS General Stores And Copier Shop | shop=copyshop | -283, -36 |
| `n1065288301` | Eagle Hairdresser | shop=hairdresser | -634, 181 |
| `n14050747210` | McKingstown at Katpadi | shop=hairdresser | -44, 545 |
| `n14298393158` | Style 632 | shop=hairdresser | -282, -73 |
| `n14026523922` | Chotta Dhobi | shop=laundry | 434, -316 |
| `n1079514257` | The Bright Fabric Care | shop=laundry | -88, -52 |
| `n14095290924` | Kamdar opticians | shop=optician | -180, 107 |
| `n14023756609` | Just Bake | shop=pastry | -124, -91 |
| `n14085271316` | Shalini Footcare And Services | shop=shoe_repair | 79, -62 |
| `n14091407084` | Shanti Stationery Store | shop=stationery | 655, 111 |
| `n1064559868` | All Maart | shop=supermarket | -635, 199 |
| `n11711551921` | Tiruvallur Statue | tourism=artwork | -366, 7 |

## Credits (for the credits screen)

- Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright).
- Elevation: Copernicus DEM GLO-30, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under
  COPERNICUS by the European Union and ESA; all rights reserved.
- three.js (MIT), vendored r170.
- Campus toolkit (MIT) from Stanford Simulator contributors.
- Generator tools, when used: Tripo (3D), ElevenLabs (audio), Google Gemini (images).

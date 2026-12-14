# The look: a reusable style recipe

The aim is a real place at 1:1, drawn as clean low-poly shapes in flat colour and gentle gradients, lit by one
designed sun, and finished with soft atmosphere. This file gives the general recipe and shader code. Pick the art
direction with the user first (SKILL.md step 0), then tune every number here toward it.

## 1. The rules that decide most arguments

1. **Real first, then stylise.** Massing, proportions, rooflines, materials, colours, openings and trees come from
   the real campus (footprints, height data, photos), then get simplified. Never invent what you can measure. Never
   stylise away what makes a place recognisable.
2. **Colour, not texture.** Every pixel is a function of a flat albedo, height (a vertical gradient), the sun
   (two tones), distance (fog) and time of day. No photo textures, normal maps or PBR materials. Small procedural or
   canvas textures are fine where a painter would add detail (stone courses, tile rows, brick bond).
3. **Shade keeps hue.** Shadow is the surface's own colour multiplied darker and cooler. It is never a lerp toward a
   fixed grey or lavender. Red brick stays red in shade; grass stays green.
4. **Clean silhouettes, painterly interiors.** Crisp edges and shadow edges. Break-up (brush dabs, leaf dabs, grass
   tufts) lives inside surfaces, in world space, so it does not swim when the camera moves.
5. **Everything fogs.** Every material ends with the same fog function. One unfogged material pops out at distance.

## 2. Two-tone lighting

One sun. Each fragment is either lit or in shade, with a tight terminator, and the shade colour is a multiplier
borrowed from the sky (cool by day, deep blue at night, warmer at golden hour).

Measured targets that read well (from reference frames of stylised open-world games):
- cast shadow on grass: about 0.40-0.45x the lit colour in red, 0.55-0.60x in blue;
- form shade on stone (a wall turned away from the sun): gentler, about 0.78x with a small blue lift;
- shade never brighter than lit (cap it at ~60% of lit luminance while the sun dominates).

```glsl
// Shared uniforms, set once per frame from the time-of-day table.
uniform vec3  uSunDir;     // unit vector toward the sun
uniform vec3  uSunTint;    // lit multiplier, ~(1.0, 0.97, 0.92) at noon, warmer at golden hour
uniform vec3  uShadeMul;   // open-shade multiplier from the sky, ~(0.42, 0.50, 0.62) by day
uniform vec3  uBounce;     // warm ground bounce on walls, ~(0.10, 0.07, 0.04)

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// albedo: flat material colour (linear). n: world normal. shadow: 0 = in cast shadow, 1 = lit (from a shadow map).
vec3 twoTone(vec3 albedo, vec3 n, float shadow) {
  float ndl  = dot(n, uSunDir);
  float lit  = smoothstep(-0.05, 0.12, ndl) * shadow;     // tight terminator, no half-tone band
  float wall = 1.0 - abs(n.y);                             // 1 on walls, 0 on ground and flat roofs

  vec3 sun   = albedo * uSunTint;
  // A face turned away from the sun sees open sky and sunlit ground: lighter and warmer than cast shadow.
  vec3 form  = albedo * mix(uShadeMul, vec3(0.80, 0.80, 0.86), 0.6) + albedo * uBounce * wall;
  vec3 cast  = albedo * uShadeMul + albedo * uBounce * wall * 0.5;
  vec3 shade = ndl < 0.0 ? form : cast;

  // Shade never brighter than ~60% of the lit colour.
  float cap = 0.6 * luma(sun) / max(luma(shade), 1e-4);
  shade *= min(1.0, cap);

  // Let two faces of a box differ: walls step down slightly as they turn from the sun.
  sun *= mix(1.0, mix(0.82, 1.0, clamp(ndl, 0.0, 1.0)), wall);
  return mix(shade, sun, lit);
}
```

Turning the look-and-feel the user described into these knobs (examples of the mapping, not styles to offer):
- **Cel-shaded anime:** keep the hard step (`step(0.0, ndl)`), add a second, narrower highlight band only on
  characters, and consider ink outlines on characters only.
- **Watercolour storybook:** soften the terminator (`smoothstep(-0.2, 0.3, ndl)`), push `uShadeMul` toward the
  paper-blue of the sky, and add a world-space paper grain into the albedo, not a screen overlay.
- **Snowy winter:** strong blue shade (`uShadeMul` ~ (0.35, 0.45, 0.70)), high albedo, warm emissive windows.
- **Moody autumn / overcast:** shrink the lit/shade contrast (shadow 0.7-0.8x), raise fog density, warm the
  bounce.

## 3. Vertical gradient materials

For hand-built landmark parts, one material that grades from a darker base to a lighter top between two heights
reads as painted and grounds the building. Share a handful across a landmark.

```glsl
uniform vec3 uBottom, uTop;
uniform vec2 uY;            // world y where the gradient starts and ends
varying vec3 vWorld;
vec3 gradientAlbedo() {
  float t = smoothstep(uY.x, uY.y, vWorld.y);
  return mix(uBottom, uTop, t);
}
```

## 4. Fog to the horizon colour

Fog colour is the sky's horizon colour in the direction you are looking, so terrain melts into the sky dome all
round. Use exponential distance fog plus analytic height fog, capped so far silhouettes survive, with slight
desaturation.

```glsl
uniform vec3  uCamPos;
uniform vec3  uHorizon;      // horizon colour away from the sun
uniform vec3  uHorizonSun;   // horizon colour toward the sun (warmer, brighter)
uniform vec4  uFog;          // x: distance density, y: height density, z: height falloff (1/m), w: max fog
uniform float uFogDesat;     // 0.15-0.22 by day

vec3 horizonColor(vec3 dir) {
  float toSun = pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 4.0);
  return mix(uHorizon, uHorizonSun, toSun);
}

vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3  v = worldPos - uCamPos;
  float d = length(v);
  // Distance part.
  float fd = 1.0 - exp(-uFog.x * d);
  // Height part: integral of density exp(-k*y) along the ray (analytic).
  float k  = uFog.z;
  float dy = v.y;
  float hInt = abs(dy) > 0.01
    ? (exp(-k * uCamPos.y) - exp(-k * worldPos.y)) / (k * dy) * d
    : exp(-k * uCamPos.y) * d;
  float fh = 1.0 - exp(-uFog.y * hInt);
  float f  = min(1.0 - (1.0 - fd) * (1.0 - fh), uFog.w);

  vec3 grey = vec3(dot(col, vec3(0.299, 0.587, 0.114)));
  col = mix(col, grey, uFogDesat * f);
  return mix(col, horizonColor(v / d), f);
}

// Night lights: add emission after fog and grading so windows and lamps stay warm.
vec3 applyFogE(vec3 col, vec3 emission, vec3 worldPos) {
  return applyFog(col, worldPos) + emission;
}
```

Starting numbers (noon, clear): distance density ~0.0002, height density ~0.00007, falloff 1/35, max 0.9. That
gives about 15% haze at 300 m and 40% at 1 km: a tree 300 m away is visibly bluer. Most first attempts have far too
little aerial perspective inside the campus.

## 5. Painted sky dome

One large sphere (or a full-screen pass) with a gradient from horizon to mid to zenith, darker on the side away from
the sun, plus a sun halo and disc. Use the same `horizonColor` as the fog so the seam disappears.

```glsl
uniform vec3 uSkyTop, uSkyMid;
uniform vec3 uSunColor;
varying vec3 vDir;            // view direction from the dome's vertex shader (position, normalized)

void main() {
  vec3 d  = normalize(vDir);
  float h = clamp(d.y, -0.2, 1.0);
  vec3 hor = horizonColor(d);
  vec3 sky = h < 0.18
    ? mix(hor, uSkyMid, smoothstep(0.0, 0.18, h))
    : mix(uSkyMid, uSkyTop, smoothstep(0.18, 0.85, h));
  // Darker and deeper opposite the sun.
  float away = 0.5 - 0.5 * dot(normalize(d.xz + 1e-4), normalize(uSunDir.xz + 1e-4));
  sky *= 1.0 - 0.10 * away * smoothstep(0.0, 0.5, h);
  // Halo and disc.
  float c = max(dot(d, uSunDir), 0.0);
  sky += uSunColor * (0.25 * pow(c, 8.0) + 0.35 * pow(c, 64.0));
  sky += uSunColor * smoothstep(0.9993, 0.9996, c) * 4.0;   // HDR disc; the tone curve rolls it off
  gl_FragColor = vec4(sky, 1.0);
}
```

Clouds: paint a cloud panorama once (canvas or an offline bake) and colour it from the palette in the dome shader,
one texture read per pixel. Cloud shade is the sky colour lightened, not grey or lavender.

## 6. Time of day as a keyframe table

Lighting is a table keyed by clock hour and interpolated. Every shader reads the same uniforms; nobody adds their own
lights.

| Field | What it drives |
|---|---|
| `skyTop`, `skyMid`, `horizon`, `horizonSun` | dome and fog colour |
| `sunTint` | lit multiplier |
| `shadeMul` | open-shade multiplier (the sky's fill) |
| `bounce` | warm ground bounce on walls |
| `fog` | densities and cap |
| `night` | 0 day .. 1 night: windows, lamps, stars |

Keys worth having: night, blue hour, sunrise, morning, noon, afternoon, golden hour, sunset, dusk. Compute the sun
direction from the campus latitude and a date (a simple solar position formula), so shadows fall the real way.
Night is deep blue carried by warm windows and lamps (complementary colours), never black.

Write your own table for the chosen mood. A snowy campus wants pale cyan horizons and blue shade; an autumn one
wants amber light and grey-blue fog; a postcard wants one hour, held.

## 7. Post-processing: little and gentle

- Render into an HDR target, then one tone curve with a soft shoulder (colours pale toward white as they burn).
- A weak, low-resolution glow (1/8 and 1/16 resolution, threshold around 1.0, low intensity).
- A gentle vignette. Optional fine grain.
- Avoid: posterize (bands skies and ground), strong bloom, chromatic aberration, lens dirt, screen-space paint
  filters. Environment outlines only if the art direction is explicitly ink or comic.

## 8. Buildings, trees, ground

- **Buildings:** flat albedo per material, vertical gradient, procedural windows in the facade shader. Glass is a
  dark, slightly tinted grey (never black, never sky-blue). Model depth: arcades, recesses, deep eaves. Their shadows
  do the work.
- **Trees:** a real branching skeleton with leaf-cluster cards on the outer twigs, so the crown reads as layered
  masses with branches showing through, not a ball on a stick. Per-tree hue, value and saturation variation. Three
  painted tones (cool shade, half-tone, light), darker toward the crown's heart, a brighter rim where backlit. Trees
  cluster in groves.
- **Ground:** variation at three scales (macro patches tens of metres wide, clump dabs, a fine brush). Grass as
  upright tufts in clumps with ground between them; blade roots take the ground colour so the grass edge vanishes.
  Wind as slow gusts over small flutter, never one uniform sine.
- **Water:** one water material for every pond and fountain: flat colour, a sky-reflection gradient, simple foam.

## 9. Deriving a palette from a different campus

1. Gather 10-20 daylight photos of the campus from free sources, mixed seasons and angles.
2. For each material (main wall, trim, roof, plinth, paving, lawn, tree foliage, water, accent), sample small
   patches in sunlit areas, not shade, highlights or reflections. Average them. A browser canvas and
   `getImageData` is enough.
3. Simplify: snap each colour toward a clean value, slightly more saturated than the photo (photos are hazy and
   tone-mapped), and keep 2-3 values per material (base, top, darker base course).
4. Write the palette table into `DESIGN.md` with hexes and where each is used. Include the school colour as an
   accent (banners, the character's clothes), not as a wall colour.
5. Check the palette in the engine at morning, noon, golden hour and night. If a material turns grey or purple in
   shade, the shade formula is wrong, not the palette.

Example palette sketches (starting points, not answers):

| Campus type | Walls | Roof | Ground | Accent |
|---|---|---|---|---|
| Red-brick Georgian | brick `#9c4a36`, trim `#efe8dc` | slate `#4a5058` | lawn `#6f9a4a` | school colour |
| Collegiate Gothic limestone | `#cbbf9f` .. `#ddd3b8` | slate `#55606a`, copper `#5f9c88` | lawn `#72a050` | stained glass |
| Brutalist concrete | `#a9a59c` .. `#c4c0b6` | flat `#8d8a84` | plazas `#bcb7ab` | banners |
| Snowy northern | brick or stone, cooler | `#e9eef5` snow | `#f2f5fa`, shade `#9fb2d6` | warm windows `#ffc27a` |
| Desert / adobe | `#c98f5e` .. `#ddb08a` | tile `#a85a3a` | gravel `#c9b38f` | turquoise |

## 10. Snapshot checklist for the look

- Recognisable as the real place from the normal camera (massing, roofline, colour, openings).
- Shade keeps the surface's hue; cast shadow darker than form shade.
- No photo textures, no shimmer in motion, no posterised bands.
- Distant things fade into the horizon colour; no unfogged material.
- Night is deep blue with warm lights, never black.
- Matches the art direction agreed in `DESIGN.md`, and does not look like Stanford Simulator.

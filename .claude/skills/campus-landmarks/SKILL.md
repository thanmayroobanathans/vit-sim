---
name: campus-landmarks
description: Build or fix the landmark buildings of a 3D campus (or any real place) from real photos, with one subagent per building working in parallel while the main session dispatches and reviews. Use when the user lists buildings to model ("the library, the chapel, the clock tower"), or lists spots and landmarks that look wrong and should match real life. Works in any three.js / WebGL world built from map data; part of the campus-simulator skill.
---

# Campus landmarks

The user gives names (or spots that look wrong). You never ask them for photos or screenshots. Subagents find real
photos, model, compare and iterate; this session stays a dispatcher and reviewer. Distilled from how Stanford
Simulator's landmarks were built and fixed.

If your agent cannot start subagents, run the same brief for one building at a time, in this session.

## 1. Read the list

- **A list of names:** "Uris Library, Sage Chapel, McGraw Tower". Most important first.
- **A list of fixes:** a position from the game's debug readout (x, y, z, ground height, camera yaw) plus a complaint
  ("this arcade is too short", "the roof should be green"). Or just a landmark name and what is off.

For each item:
- Resolve it against the map data, not memory: the OpenStreetMap building (id, footprint, height or levels tags)
  and its position in the world's local coordinates. Ask the user only about a name you cannot place.
- A position well above the ground height usually means the player was mid-jump, not standing on something. Check
  before calling it a bug.
- A terse complaint is fine: have the agent reproduce the view and state its reading. If it finds nothing wrong,
  bring the question back to the user instead of guessing.

## 2. Group, then dispatch in parallel

One subagent per building, or per cluster that shares code (a quad and its arcades; every bike rack), about 8 at
most at once, all started in the same message, in the background. Group by code, not by geography: two agents must
never edit the same function. Give every landmark its own builder file (for example `src/landmarks/<name>.js`)
registered in one list, so most agents never touch a shared file at all.

Typical clusters:
| Cluster | Where the change lives |
|---|---|
| One landmark | its own builder file |
| Wrong colours or materials on ordinary buildings | the per-building style table / data |
| Street furniture (racks, lamps, benches) | the props code and its placement |
| Terrain, paving, lawns | the ground grading and ground paint code |

Give each agent a short role prefix for its snapshot names. If an agent dies on a network error, resume that same
agent (it keeps its context) and tell it to re-read files first.

## 3. The brief (every agent gets all of this)

- The project's own rules file (AGENTS.md, CLAUDE.md, DESIGN.md or similar), the user's words close to verbatim,
  the building name, OSM id, footprint, position, and the art direction.
- **Find real ground-level photos before modelling:** Wikimedia Commons, the university's own pages, architects' and
  contractors' pages, ArchDaily, student newspapers, Mapillary, map photos viewed in a browser. Satellite images and
  LiDAR give plan and height only; finishes, railings and details guessed from them have been wrong (a steel grating
  footbridge was first modelled as concrete on a pier).
- **Report honestly:** which photos were actually viewed and what each one changed, what is inferred with no photo,
  what is still missing.
- **A failed image read is not a view.** An image request can come back empty, blocked or rate-limited. That image
  was not seen: don't describe it, list it as viewed, or build from it. Retry later or say so. (An agent once invented
  details from photos it never saw.)
- **Iterate against the photos:** reproduce the user's view (or a photo's viewpoint) and save a before snapshot.
  Compare massing, roofline, colours, openings, trees and ground. Fix the three biggest differences, snapshot again,
  repeat.
- **Style and budget:** the project's art direction; about 20k triangles and at most 3 draw calls per building,
  merged geometry, shared materials. Model what reads at 20-60 m (bays, arches, cornices, towers, roof pitch and
  overhang) and paint anything smaller. Arches 8-12 segments, round things 8-16 sides. Depth (arcades, recesses,
  eaves) does more than detail.
- **Done** = matches the photos from the user's view and at ground level, no console errors, WebGL error 0, frame
  time measured before and after, a short note in the project log, no commit.

### Rules to repeat in every brief (each one cost something once)

- **Editing:** shared files take small exact edits only, re-read right before each. No scripted
  read-modify-write of a shared file: it can silently overwrite another agent's edit. Never revert or `git checkout`.
- **Privacy:** never put the user's email or name in a web request (including a `User-Agent`). Use a generic client
  name even if a site asks for contact details.
- **Logins:** no creating or using accounts. If an asset sits behind a login, report the link so the user can get it.
- **Third-party models:** don't import them. Reference photos and models visually only. Downloads go in their own
  scratch folder and are never executed.
- **Servers:** each agent runs its own local server on its own unusual port and uses its own browser tab. Leave other
  ports and tabs alone. Stop the server and close the tab when done: stale game tabs keep using the GPU and make
  everyone's frame-time numbers meaningless.
- **Hidden tabs:** a background or hidden tab throttles animation frames and may report a 0x0 canvas. Give the world
  a "render N frames and save a snapshot" handle and use it; resize the viewport before measuring.
- **Benching:** frame times are noise while other agents run. Compare fresh loads, alternated, several runs each, and
  lean on draw calls and triangle counts when the milliseconds overlap.
- **Silent failures:** a builder that fails to load may only log a warning. Check that the landmark is actually
  registered and present, not just that the console has no errors.

### Modelling facts worth passing on

- Coplanar faces z-fight: keep overlays (signs, trims, windows) a few centimetres proud of the wall, or offset at build
  time. Don't rely on polygon-offset tricks.
- When a hand-built landmark replaces an extruded map building, remove the extruded one (by OSM id) so they don't
  overlap.
- Paving that replaces lawn must also remove the grass instances there.
- Trees and props in sunken or raised areas need the real ground height there, not the base terrain.
- Map data and old LiDAR predate recent buildings. Those need photos for heights too.

## 4. Review every result yourself

An agent's report is a claim. For each one:
- Look at its after snapshots, including the user's exact view, next to the photos it cites.
- Tell the user plainly what changed and what is still off, with sources. Flag anything inferred or invented, like a
  position no source confirmed. Say so when a result missed what was asked.
- If the result is weak, send the same agent back with exactly what to fix.

## 5. Final pass, with everything loaded together

After the last agent, with no other game tabs open: visit every landmark and every reported spot from the player's
eye, snapshot it, read the console, check the WebGL error is 0, and measure frame time at the spawn view against the
number from before. Confirm every builder is registered. Close your tabs and stop your servers.

## 6. Commit

Agents don't commit. Commit when the user asks. If other sessions share the working tree, check `git status` first
and say exactly what you're including.

# PROGRESS

Source of truth between sessions (this VM's files don't persist). A fresh session continues from:
"Continue the VIT simulator from PROGRESS.md". Read `DESIGN.md` first, then this file top to bottom.

## Status (2026-12-14)

- Part A: done. Plugins (claude-code-setup, claude-mem@thedotmack, ponytail) installed for the session only; graphify
  0.9.130 and strix 1.8.0 installed with uv; Docker daemon not running (start it only for Part D).
- A3 (automation recommender): deferred by the user until after Part B. Run it by following
  `claude-code-setup:claude-automation-recommender` and show the suggestions; apply none until the user picks.
- Part B: B1-B4 and B6 done. **B5 blocked** on Overpass (see Open problems). B7 (graphify) and B8 (first commit and
  push, with the user's go-ahead) not started.
- Nothing committed yet. Branch in the clone: `claude/awesome-shannon-sot20k`. The user allowed pushes to `main` only
  after Part A approval, per phase, and asked to be asked before the first commit and push (B8).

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

Pending B5's resolution report. Names that can't be placed in OSM go here for the user to add in the iD editor.

## Open problems

1. **Overpass unreachable (blocks B5).** `overpass-api.de` is allowed, but the egress tunnel closes during the TLS
   exchange (`ws_closed_mid_exchange`), repeatedly. The mirrors are refused by the network policy (proxy 403):
   `overpass.kumi.systems`, `overpass.private.coffee`, `maps.mail.ru`. The user adds one; then point
   `tools/fetch_campus.py` at it with a new `--overpass URL` flag (smallest change, with a test). No other workaround.
2. **Wildcard hosts** (`*.openstreetmap.org`, `*.wikipedia.org`, `*.tripo3d.ai`) can only be added in the environment
   settings; exact hosts were added instead.
3. Docker daemon not running; `dockerd` is installed. Start it only when Part D (Strix) needs it.
4. Pages workflow pins `actions/checkout@v4`, `configure-pages@v5`, `upload-pages-artifact@v3`, `deploy-pages@v4`.
   Couldn't check for newer majors (`gh api` can't read the `actions/*` repos from this session).
5. The campus-simulator and campus-landmarks skills have no licence file of their own; Stanford Simulator offers
   them as free downloads for coding agents, and their toolkit is MIT. Attribution kept in their SKILL.md files.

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

// main.js: load the baked campus, build the world in stages while the HTML loading bar moves, then run the loop.
//
// URL parameters (all optional):
//   ?at=<place>     spawn at a named place (slug or prefix: ?at=sjt, ?at=mh-k) or at local metres (?at=120,-40)
//   ?time=<t>       noon | golden | dusk | night | an hour (7.5); holds that time instead of the cycle
//   ?q=<preset>     auto | low | high | ultra (this visit only; Settings remembers a choice)
//   ?look=<look>    real | painted (this visit only)
//   ?play           skip the title screen
//   ?debug          window.toolkit handles: snap, step, bench, go, look, freeCam, info
//   ?data=<name>    another baked data file (default: vit)
//   ?dash           start a Class Dash (a timed run between blocks; off the menus: free roaming is the game)
import * as THREE from 'three';
import { makeHeightField, buildTerrain } from './terrain.js';
import { paintGround } from './ground.js';
import { buildBuildings } from './buildings.js';
import { buildTrees } from './trees.js';
import { buildSky } from './sky.js';
import { createPlayer } from './player.js';
import { mountCustomizer } from './character.js';
import { installDebug } from './debug.js';
import { LANDMARKS, buildLandmarks } from './landmarks/index.js';
import { createShadows } from './shadows.js';
import { createPost } from './post.js';
import { buildGrass } from './grass.js';
import { buildProps } from './props.js';
import { buildWater } from './water.js';
import { buildRail } from './rail.js';
import { buildDetails } from './details.js';
import { buildLife } from './life.js';
import { createInteriors } from './interiors.js';
import { inside } from './geom.js';
import { applyTime, U } from './look.js';
import { PRESETS as TIMES, parseTime } from './tod.js';
import { buildPlaces } from './places.js';
import { PRESETS, bootPreset, pixelRatio, autoScale, gpuClass, shadowStrikes } from './quality.js';
import { loadDetail } from './textures.js';
import { tourStops, tourPose } from './flyover.js';
import { createColliders } from './colliders.js';
import { buildBalls } from './balls.js';
import { installTouch } from './touch.js';
import { createMaps } from './map.js';
import { createRoute } from './route.js';
import { BLOCKS, makeRoute, createRun, routeKey, fmt } from './dash.js';
import { unlockAudio, setMuted, chime, countdown, warn, bell, fanfare } from './sfx.js';
import { createGame } from './game/index.js';
import { createNet } from './net/index.js';
import { buildBoundary } from './boundary.js';

const $ = id => document.getElementById(id);
const bar = (p, text) => { $('bar').style.transform = `scaleX(${p})`; if (text) $('status').textContent = text; };
const tick = () => new Promise(r => setTimeout(r, 0)); // let the bar paint between build stages
const fail = msg => { $('status').textContent = msg; $('loading').classList.add('error'); $('loading').classList.remove('done'); throw new Error(msg); };
const store = { get: k => { try { return localStorage.getItem(`btb.${k}`); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(`btb.${k}`, v); } catch { /* private mode */ } } };

async function getJSON(url, required = true, progress = null) { // streamed, so the bar moves while it downloads
  const res = await fetch(url).catch(() => null);
  if (!res || !res.ok) { if (required) fail(`Could not load ${url}. Check your connection and reload.`); return null; }
  const total = +res.headers.get('Content-Length') || 0, reader = res.body.getReader(), parts = [];
  for (let got = 0; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (total && progress) progress(got / total);
  }
  return JSON.parse(await new Blob(parts).text());
}

// The GPU's unmasked name, from a throwaway context (Auto picks Ultra for a discrete card). '' when hidden.
function probeGPU() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2'), ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const s = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return String(s || '');
  } catch { return ''; }
}

// Offline play and the installed app: register the service worker on the real site only (not the local dev
// server, where it would serve stale files, and not in the Android/Windows apps, which already ship every file).
function registerSW() {
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || location.protocol === 'app:' || window.Capacitor;
  if (!local && 'serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
registerSW();

async function main() {
  const canvas = $('view');
  if (!canvas.getContext('webgl2')) fail('This needs WebGL 2. Try a recent Chrome, Firefox or Safari.');
  const qs = new URLSearchParams(location.search), name = qs.get('data') || 'vit';
  const touch = matchMedia('(pointer: coarse)').matches;
  const qualityChoice = qs.get('q') || store.get('quality') || 'auto';
  const gpuName = probeGPU(), gpu = gpuClass(gpuName);
  const preset = bootPreset(qualityChoice, touch, gpu), P = PRESETS[preset];
  let lookChoice = ({ real: 'real', painted: 'painted' })[qs.get('look')] || store.get('look') || 'painted';
  U.uRealism.value = lookChoice === 'real' ? 1 : 0;

  bar(0.02, 'Loading the campus map');
  const [data, names, style] = await Promise.all([
    getJSON(`data/${encodeURIComponent(name)}.json`, true, f => bar(0.02 + 0.4 * f)),
    getJSON(`data/${encodeURIComponent(name)}-names.json`, false),
    getJSON(`data/${encodeURIComponent(name)}-style.json`, false),
  ]);
  const credits = data.credits || [];
  $('credit-dem').textContent = credits.filter(c => !c.includes('OpenStreetMap')).map(c => c.startsWith('Buildings') ? `${c}.` : `Elevation: ${c}.`).join(' ') || 'Elevation: none (flat ground).';
  const slow = setTimeout(() => bar(0.6, 'Still building: phones take a little longer'), 12000);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: P.aa, powerPreference: 'high-performance' });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1, 0.3, 9000);
  canvas.addEventListener('webglcontextlost', e => { // phones drop the GPU context under memory pressure
    e.preventDefault(); store.set('quality', 'low');
    $('status').innerHTML = 'The graphics reset. <button id="reload">Reload on Low</button>';
    $('loading').classList.add('error'); $('loading').classList.remove('done');
    $('reload').addEventListener('click', () => location.reload());
  });

  bar(0.45, 'Terrain and ground'); await tick();
  const field = makeHeightField(data.terrain), { heightAt } = field;
  const ground = paintGround(data, field, renderer);
  const terrainMesh = buildTerrain(field, ground.texture); scene.add(terrainMesh);

  bar(0.6, 'Buildings'); await tick();
  const buildings = buildBuildings(data, heightAt, new Set(Object.keys(LANDMARKS)), style || {});
  // static solids every module can register (trees, props, gates, walls...); the player pushes out of them each frame
  const colliders = createColliders();
  const landmarks = buildLandmarks(buildings.records, heightAt, colliders);
  scene.add(buildings.group, landmarks.group);

  bar(0.8, 'Trees and sky'); await tick();
  const trees = buildTrees(data, heightAt, buildings, ground, P.treeFar, colliders);
  const sky = buildSky();
  scene.add(trees.group, sky.mesh);
  const ctx = { THREE, data, heightAt, buildings, ground, preset, scene, colliders };
  const rail = buildRail(ctx);
  const details = buildDetails(ctx); // roof plant, sunshades, kerbs and road paint near the camera (LOD cells)
  const life = buildLife(ctx); // students, buses, cabs, cyclists, parked two-wheelers, gate-road traffic (life.js)
  const balls = buildBalls(ctx); // footballs, basketballs and cones to kick (balls.js, physics.js)
  const boundary = buildBoundary(ctx); // compound wall and every gate (boundary.js); gates open for player.pos
  const extras = [buildGrass(ctx), buildProps(ctx), buildWater(ctx), rail, details, life, balls, boundary]; // look-pass modules, one owner each
  for (const e of extras) scene.add(e.group);
  // on Low the flat ground, the grass and the small roof/street details only receive shadows: drawing them into the
  // shadow map would cost more triangles than everything that visibly casts in the 80 m box
  const shadowHide = preset === 'low' ? [sky.mesh, terrainMesh, extras[0].group, details.group].filter(Boolean) : [sky.mesh];
  const shadows = createShadows(renderer, scene, P.shadowMap, { hide: shadowHide, size: P.shadowSize || 180 });
  const detail = loadDetail(renderer, preset);
  const post = createPost(renderer, scene, camera, preset);

  const interiors = createInteriors({ buildings, heightAt, data });
  scene.add(interiors.group);
  const intent = { x: 0, y: 0, run: false, lookX: 0, lookY: 0, jump: false, bike: false };
  const player = createPlayer({ camera, dom: canvas, heightAt, buildings, intent,
    onRide: on => document.querySelector('.t-bike')?.setAttribute('aria-pressed', String(on)), interiors, colliders });
  scene.add(player.rig);
  boundary.follow(player.pos);
  balls.attach(player);
  const places = buildPlaces(data, names?.names || {});

  // the nearest spot outside every building (spiral search), so travel never lands inside a wall
  const solid = (x, z) => buildings.grid.at(x, z).some(b => inside(b.rings, x, z));
  const free = (x, z) => !solid(x, z) && [0, 1, 2, 3, 4, 5, 6, 7].every(k => !solid(x + Math.cos(k * 0.785) * 2.5, z + Math.sin(k * 0.785) * 2.5));
  // outside=true also rules out courtyards (inside a building's outer ring), so a building's spawn is in front of it
  const enclosed = (x, z) => buildings.grid.at(x, z).some(b => inside([b.rings[0]], x, z));
  function freeSpot(x, z, outside = false) {
    for (let k = 0, a = 0; k < 2500; k++, a += 0.7) { const r = k * 0.6, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (free(px, pz) && !(outside && enclosed(px, pz))) return [px, pz]; }
    return outside ? freeSpot(x, z) : [x, z];
  }

  // ---- HUD: banners when entering a named place, the label under the minimap
  let bannerTimer = 0, current = null, placeAt = 0;
  const dash = { run: null, wait: 0, doors: null, bike: false };
  function banner(p) {
    if (!p || dash.run) return; // during a Class Dash the run panel says where to go
    $('banner').querySelector('.b-kind').textContent = p.tier === 1 ? 'Landmark' : p.kind;
    $('banner').querySelector('.b-name').textContent = p.name;
    $('banner').classList.add('on'); clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => $('banner').classList.remove('on'), 3500);
  }
  function updatePlace(now, force = false) {
    if (!force && now - placeAt < 250) return; placeAt = now;
    const p = places.at(player.pos.x, player.pos.z);
    if (p !== current) { current = p; $('where').textContent = p?.name || ''; if (p) banner(p); }
  }
  // the most open direction from (x, z): the longest clear line (up to 60 m) of 16, so the camera never faces a wall
  function openYaw(x, z) {
    let best = 0, yaw = 0;
    for (let k = 0; k < 16; k++) {
      const a = k * Math.PI / 8, dx = -Math.sin(a), dz = -Math.cos(a); // yaw a looks along (-sin a, -cos a)
      let d = 2; while (d < 60 && !solid(x + dx * d, z + dz * d)) d += 2;
      if (d > best) { best = d; yaw = a; }
    }
    return yaw;
  }
  function travel(x, z, p = null) {
    if (dash.run) stopDash(); // fast travel would skip the run: it ends the Class Dash
    const building = p?.rings && solid(p.x, p.z) || enclosed(x, z);
    let [fx, fz] = freeSpot(x, z, building);
    if (building) { // step back (up to 18 m) so the whole front is in view, stopping short of anything behind us
      const d = Math.hypot(fx - x, fz - z) || 1, ux = (fx - x) / d, uz = (fz - z) / d;
      for (let k = 0; k < 9 && free(fx + ux * 2, fz + uz * 2) && !enclosed(fx + ux * 2, fz + uz * 2); k++) { fx += ux * 2; fz += uz * 2; }
    }
    // a building: look at it from outside (yaw a looks along (-sin a, -cos a)); open ground: the most open way
    player.go(fx, fz); player.look(building ? Math.atan2(fx - x, fz - z) : openYaw(fx, fz)); current = null; updatePlace(performance.now(), true);
    if (p && current !== p) banner(p); // a point place next to where we landed
  }

  const maps = createMaps({ data, places, player, travel, onRoute: p => route.go(p),
    els: { mini: $('mini'), full: $('mapview'), fullCanvas: $('mapcanvas'), search: $('search'), results: $('results') } });
  // Go to (src/route.js): the map's Walk buttons draw the shortest walk to a place's door on the ground
  const route = createRoute({ THREE, data, heightAt, buildings, places, player, maps, interiors,
    els: { chip: $('route'), name: $('route-name'), dist: $('route-dist'), close: $('route-x') } });
  scene.add(route.group);
  $('btn-map').addEventListener('click', () => maps.show(true));
  $('map-close').addEventListener('click', () => maps.show(false));
  // the optional game layer (src/game): Discover VIT and Campus Conquest; G or the flag button opens its panel
  const game = createGame({ THREE, scene, camera, places, player, heightAt, freeSpot, preset });
  // Play with friends (src/net): rooms by code over WebRTC, friends drawn with name tags, Conquest shared
  const net = createNet({ THREE, scene, camera, player, game, data, start: () => { if (!playing) play(); } });
  if (touch) { $('touch').hidden = false; installTouch($('touch'), intent, { onMap: () => maps.show(true) }); $('hint').hidden = true; }

  // ---- spawn: ?at=, else the plaza inside the main gate, looking into campus
  const at = qs.get('at'), xy = at && at.split(',').map(Number);
  const spawn = xy && xy.length === 2 && xy.every(Number.isFinite) ? { x: xy[0], z: xy[1] } : (at && places.bySlug(at)) || places.bySlug('main-gate-fountain') || { x: 0, z: 0 };
  travel(spawn.x, spawn.z, spawn.name ? spawn : null);
  if (qs.get('route')) route.go(places.bySlug(qs.get('route'))); // ?route=<place slug>: start with a route shown

  // ---- time of day: the cycle runs one game hour per real minute; Settings or ?time= can hold a preset hour
  const fixed = parseTime(qs.get('time'));
  let timeChoice = fixed !== null ? 'fixed' : store.get('time') || 'cycle', hour = fixed ?? (timeChoice in TIMES ? TIMES[timeChoice] : 9.5);
  const setTime = v => { timeChoice = v; store.set('time', v); if (v in TIMES) hour = TIMES[v]; syncSettings(); };

  let soundChoice = store.get('sound') || 'on';
  setMuted(soundChoice === 'off');
  addEventListener('pointerdown', unlockAudio, { once: true }); addEventListener('keydown', unlockAudio, { once: true });

  // ---- settings and title screens
  function syncSettings() {
    for (const seg of document.querySelectorAll('.seg')) {
      const k = seg.dataset.setting, cur = k === 'quality' ? qualityChoice : k === 'sound' ? soundChoice : k === 'look' ? lookChoice : timeChoice;
      for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === cur));
    }
  }
  document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
    const k = b.parentElement.dataset.setting;
    if (k === 'time') setTime(b.dataset.v);
    else if (k === 'sound') { soundChoice = b.dataset.v; store.set('sound', soundChoice); setMuted(soundChoice === 'off'); syncSettings(); }
    else if (k === 'look') { lookChoice = b.dataset.v; store.set('look', lookChoice); U.uRealism.value = lookChoice === 'real' ? 1 : 0; syncSettings(); }
    else if (b.dataset.v !== qualityChoice) { store.set('quality', b.dataset.v); qs.delete('q'); location.search = qs.toString(); }
  }));
  syncSettings();
  let playing = false, settingsFrom = null;
  let customizing = false; // the title's Customize screen: the camera turns to face the student (player.showcase)
  const screen = id => { for (const s of ['title', 'settings', 'credits', 'customize']) $(s).hidden = s !== id; customizing = id === 'customize'; };
  mountCustomizer($('cz-body'), player);
  $('btn-customize').addEventListener('click', () => screen('customize'));
  $('cz-done').addEventListener('click', () => screen('title'));
  const play = () => { playing = true; screen(null); $('hud').hidden = false; canvas.focus(); updatePlace(performance.now(), true); };
  $('btn-play').addEventListener('click', play);
  $('btn-title-settings')?.addEventListener('click', () => { settingsFrom = 'title'; screen('settings'); });
  $('btn-settings').addEventListener('click', () => { settingsFrom = null; screen('settings'); });
  $('settings-back').addEventListener('click', () => screen(settingsFrom));
  $('btn-credits').addEventListener('click', () => screen('credits'));
  $('credits-back').addEventListener('click', () => screen('title'));
  addEventListener('keydown', e => {
    if (e.target.closest?.('input')) return;
    if (e.code === 'KeyM' && playing) maps.toggle();
    if (e.code === 'KeyG' && playing) game.toggle();
    if (e.code === 'Escape') { if (game.isOpen()) game.show(false); else if (maps.isOpen()) maps.show(false); else if (!$('settings').hidden) $('settings-back').click(); else if (customizing) $('cz-done').click(); else if (!$('dash-result').hidden) $('dash-close').click(); else if (dash.run) stopDash(); }
  });

  // ---- Class Dash (dash.js): three classes at different blocks before the bell
  // The beacon: a tall soft column of light over the next class's door, and a ring on the ground. 2 draw calls.
  const beacon = new THREE.Group();
  {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uT: { value: 0 } },
      vertexShader: 'varying float vH; void main() { vH = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uT; varying float vH;
        void main() { float a = (1.0 - vH) * (0.55 + 0.25 * sin(uT * 4.0 - vH * 12.0)); gl_FragColor = vec4(vec3(1.0, 0.78, 0.25) * a, a); }`,
    });
    beacon.add(new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 80, 20, 1, true).translate(0, 40, 0), mat));
    beacon.add(new THREE.Mesh(new THREE.RingGeometry(3.2, 4.2, 32).rotateX(-Math.PI / 2).translate(0, 0.15, 0),
      new THREE.MeshBasicMaterial({ color: 0xffc23f, transparent: true, opacity: 0.8, depthWrite: false })));
    beacon.visible = false; beacon.userData.mat = mat;
    scene.add(beacon);
  }
  function doors() { // each academic block's door: the spot outside it that fast travel would land on
    if (!dash.doors) dash.doors = BLOCKS.map(sl => places.bySlug(sl)).filter(Boolean).map(p => {
      const [x, z] = freeSpot(p.x, p.z, true); return { id: p.id, name: p.name, x, z };
    });
    return dash.doors;
  }
  const short = name => name.split(' · ')[0];
  function startDash() {
    if (!playing) return;
    unlockAudio(); $('dash-result').hidden = true;
    const start = { x: player.pos.x, z: player.pos.z }, route = makeRoute(doors(), start, Math.random);
    if (route.length < 2) return;
    dash.bike = player.state.bike;
    dash.run = createRun(route, start, dash.bike); dash.wait = 1.4;
    $('dash').hidden = false; $('dash').classList.remove('warn'); $('hint').hidden = true;
    $('banner').classList.remove('on');
    countdown(); dashTarget();
  }
  function stopDash() {
    dash.run = null; dash.wait = 0; beacon.visible = false; maps.setTarget(null);
    $('dash').hidden = true; $('dash-go').hidden = true; if (!touch) $('hint').hidden = false;
  }
  function dashTarget() {
    const t = dash.run.target();
    beacon.position.set(t.x, heightAt(t.x, t.z), t.z); beacon.visible = true; maps.setTarget(t);
    $('dash').querySelector('.d-name').textContent = t.name;
    $('dash').querySelector('.d-leg').textContent = `${dash.run.leg + 1} / ${dash.run.route.length}`;
  }
  function dashResult() {
    const run = dash.run, key = `dash.${routeKey(run.route)}${dash.bike ? '.bike' : ''}`, best = +store.get(key) || 0;
    const el = $('dash-result'), title = el.querySelector('.r-title');
    title.textContent = run.late ? 'Late! The bell rang' : 'Made it before the bell';
    title.className = `r-title ${run.late ? 'late' : 'win'}`;
    el.querySelector('.r-sub').textContent = `${run.route.map(p => short(p.name)).join(' → ')}${dash.bike ? ' · on the bike' : ' · on foot'}`;
    el.querySelector('.r-time').textContent = run.late ? `${run.leg} of ${run.route.length} classes` : fmt(run.t);
    el.querySelector('.r-splits').innerHTML = '';
    run.route.forEach((p, i) => {
      const li = document.createElement('li');
      li.textContent = `${p.name}: ${i < run.splits.length ? fmt(run.splits[i]) : 'missed'}`;
      el.querySelector('.r-splits').append(li);
    });
    let bestText = `The bell gave you ${fmt(run.limit)}.`;
    if (!run.late) {
      if (!best || run.t < best) { store.set(key, run.t.toFixed(2)); bestText += best ? ` New best on this route (was ${fmt(best)})!` : ' Your first time on this route.'; }
      else bestText += ` Best on this route: ${fmt(best)}.`;
    }
    el.querySelector('.r-best').textContent = bestText;
    stopDash(); el.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }
  $('dash-again').addEventListener('click', () => { $('dash-result').hidden = true; startDash(); canvas.focus(); });
  $('dash-close').addEventListener('click', () => { $('dash-result').hidden = true; canvas.focus(); });
  function dashTick(dt) {
    if (!dash.run) return;
    const d = $('dash');
    if (dash.wait > 0) { // 3, 2, 1, go: the clock waits
      dash.wait -= dt; const n = Math.ceil(dash.wait / 0.35);
      $('dash-go').hidden = false; $('dash-go').textContent = dash.wait > 0.35 ? String(Math.min(3, n - 1)) : 'GO';
      if (dash.wait <= 0) setTimeout(() => { $('dash-go').hidden = true; }, 350);
    } else {
      for (const ev of dash.run.update(dt, player.pos)) {
        if (ev === 'class') { chime(); dashTarget(); }
        else if (ev === 'warn') { warn(); d.classList.add('warn'); }
        else if (ev === 'done') { chime(); fanfare(); dashResult(); return; }
        else if (ev === 'late') { bell(); dashResult(); return; }
      }
    }
    beacon.userData.mat.uniforms.uT.value += dt;
    const t = dash.run.target(), dx = t.x - player.pos.x, dz = t.z - player.pos.z, a = player.state.camYaw;
    const rx = dx * Math.cos(a) - dz * Math.sin(a), fy = -dx * Math.sin(a) - dz * Math.cos(a); // camera right, forward
    d.querySelector('.d-arrow').style.transform = `rotate(${Math.atan2(rx, fy)}rad)`;
    d.querySelector('.d-dist').textContent = `${Math.round(Math.hypot(dx, dz))} m`;
    d.querySelector('.d-time').textContent = fmt(dash.run.left());
  }

  // title flyover: the camera circles each VIT landmark in turn and glides to the next (src/flyover.js), its name
  // under the title; falls back to a slow orbit over the campus if none of the landmarks are in the data
  const stops = tourStops(data.buildings, heightAt), fly = { t: 0, a: 0.6, name: '' };
  const tourName = document.getElementById('tour-name');
  function flyover(dt) {
    fly.t += Number.isFinite(dt) ? dt : 0;
    const p = tourPose(stops, fly.t);
    if (p) {
      camera.position.set(...p.pos); camera.lookAt(...p.at);
      if (tourName && p.name !== fly.name) { fly.name = p.name; tourName.textContent = p.name; }
    } else {
      fly.a += dt * 0.035;
      camera.position.set(Math.cos(fly.a) * 480, heightAt(0, 0) + 150, Math.sin(fly.a) * 336); camera.lookAt(0, 20, 0);
    }
    if (Math.abs(camera.fov - 50) > 0.05) { camera.fov = 50; camera.updateProjectionMatrix(); }
  }

  // ---- size and Auto quality
  let scale = 1, winMs = 0, winN = 0;
  const resize = () => {
    const w = innerWidth || 1280, h = innerHeight || 800; // a hidden pane can report 0x0
    renderer.setPixelRatio(pixelRatio(w, h, devicePixelRatio || 1, preset, scale));
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); post.resize(w, h);
  };
  addEventListener('resize', resize); resize();
  let strikes = 0;
  function auto(ms) {
    if (qualityChoice !== 'auto') return;
    winMs += ms; winN++;
    if (winMs < 2000) return;
    const avg = winMs / winN, next = autoScale(scale, avg, P.targetMs); winMs = winN = 0;
    strikes = shadowStrikes(strikes, scale, avg, P.targetMs);
    if (strikes >= 2 && shadows.stats.on) shadows.setEnabled(false);   // a weak phone: drop the sun shadows
    if (next !== scale) { scale = next; resize(); }
  }

  const frame = dt => {
    if (timeChoice === 'cycle') hour = (hour + dt / 60) % 24;
    applyTime(playing || fixed !== null ? hour : TIMES.golden);
    const fc = window.toolkit?.freeCam; // debug: a free camera { pos: [x, y, z], at: [x, y, z] }
    if (playing) { if (!maps.isOpen()) { interiors.update(player.pos); player.update(dt); rail.collide(player.pos); life.collide(player.pos); } dashTick(dt); } else if (customizing) player.showcase(dt); else flyover(dt);
    if (fc) { camera.position.set(...fc.pos); camera.lookAt(...fc.at); }
    if (playing) { // indoors in a landmark: hide its outside model (its own floor slabs would cover the ceiling)
      const inId = interiors.insideOf(player.pos.x, player.pos.z) || interiors.insideOf(camera.position.x, camera.position.z);
      for (const o of landmarks.group.children) o.visible = o.name !== `landmark:${inId}`;
    }
    sky.update(camera.position); trees.update(camera.position); for (const e of extras) e.update(camera, dt, hour); shadows.update(camera);
    if (playing) {
      const now = performance.now();
      updatePlace(now); route.update(dt); maps.drawMini(now); game.update(dt, hour);
      const h = Math.floor(hour), m = Math.floor((hour - h) * 60);
      $('clock').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    net.update(dt, playing);
    post.render(dt);
  };
  const info = { name, preset, gpu: gpuName, look: () => lookChoice, detail: detail.stats, post: post.stats, shadows: shadows.stats, grass: extras[0].stats, props: extras[1].stats, water: extras[2].stats, rail: rail.stats, details: details.stats, life: life.stats, balls: balls.stats, boundary: boundary.stats, colliders: colliders.stats, interiors: interiors.stats, buildings: buildings.stats, landmarks: landmarks.stats, trees: trees.stats, places: places.list.length, game: game.stats, net: net.stats, route: route.stats };
  if (qs.has('debug')) {
    installDebug({ renderer, frame, player, heightAt, info });
    Object.assign(window.toolkit, { dash, startDash, stopDash, rail, interiors, scene, camera, colliders }); // Class Dash and the railway, for bot playtests
    window.toolkit.net = net; window.toolkit.game = game; window.toolkit.route = route; window.toolkit.places = places; // the game layer: game.simulate(s), game.show(), game.conquest (getState, applyRemote, ...)
    const r = renderer.info; // for the qa-release canvas inspector
    Object.defineProperty(window, '__THREE_GAME_DIAGNOSTICS__', { get: () => ({ renderer: { calls: r.render.calls, triangles: r.render.triangles, geometries: r.memory.geometries, textures: r.memory.textures } }) });
  }
  console.info('built', info);

  let last = performance.now();
  renderer.setAnimationLoop(t => { const ms = t - last; last = t; auto(ms); frame(Math.min(0.1, ms / 1000)); });
  clearTimeout(slow);
  bar(1, '');
  $('loading').classList.add('done');
  if (qs.has('play')) { play(); if (qs.has('dash')) startDash(); } else screen('title');
}

main().catch(e => { console.error(e); if (!$('loading').classList.contains('error')) fail(`Something went wrong: ${e.message}`); });

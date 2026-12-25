// real.js: Real 3D mode. Walk or fly through Google's photorealistic 3D scan of VIT Vellore (Map Tiles API,
// Photorealistic 3D Tiles), streamed with NASA-AMMOS 3DTilesRendererJS (vendor/3d-tiles, Apache-2.0).
//
// - Needs the player's own Google Maps API key (Map Tiles API enabled). The key comes from ?key= (removed from the
//   address bar at once), this browser's localStorage, or a value the deploy injects (window.VITSIM_GMAPS_KEY).
//   It is never stored anywhere else.
// - Google's terms: tiles are streamed live and never saved; the Google logo and the data attributions stay on screen.
// - The scan's lighting is baked into its photos, so materials are unlit and there is no time of day here.
// - Walking: the player stands on the scanned surface (a ray down at each step), climbs kerbs and stairs up to 0.6 m,
//   and is stopped by walls (rays at knee and chest height). Fly mode (F) has no collision.
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import {
  TilesRenderer, GoogleCloudAuthPlugin, GLTFExtensionsPlugin, ReorientationPlugin, TilesFadePlugin, TileCompressionPlugin,
} from '../../vendor/3d-tiles/tiles.js';
import { placeList, groundVelocity, stepFoot, DETAIL, autoDetail, pickKey } from './walk.js';

const DEG = Math.PI / 180, EYE = 1.65, WALK = 1.6, RUN = 5.0, JUMP = 5.2;
const $ = id => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const touch = matchMedia('(pointer: coarse)').matches;
if (touch) document.body.classList.add('touch');

let key = pickKey({ query: qs.get('key'), stored: store.get('vitsim.gmapsKey'), built: window.VITSIM_GMAPS_KEY });
if (qs.has('key')) { qs.delete('key'); history.replaceState(null, '', location.pathname + (qs.toString() ? `?${qs}` : '')); }

const status = (msg) => { $('status').hidden = !msg; if (msg) $('status').textContent = msg; };

// ---- renderer, scene, camera ------------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: !touch, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? 1.5 : 2));
const scene = new THREE.Scene();
const SKY = new THREE.Color('#a9c8e6');
scene.background = skyTexture();
scene.fog = new THREE.Fog(SKY, 2500, 14000);
const camera = new THREE.PerspectiveCamera(70, 1, 0.25, 30000);
camera.rotation.order = 'YXZ';

function skyTexture() { // a soft vertical gradient behind the scan (the scan has its own sky in its photos)
  const c = document.createElement('canvas'); c.width = 2; c.height = 256;
  const g = c.getContext('2d'), grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#4f86c6'); grad.addColorStop(0.55, '#a9c8e6'); grad.addColorStop(1, '#e6dccb');
  g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

// ---- detail -----------------------------------------------------------------------------------------------------
const DETAIL_ORDER = ['auto', 'low', 'medium', 'high', 'ultra'];
let detailChoice = DETAIL_ORDER.includes(store.get('vitsim.real.detail')) ? store.get('vitsim.real.detail') : 'auto';
const detailLevel = () => detailChoice === 'auto' ? autoDetail(touch, devicePixelRatio) : detailChoice;
function applyDetail() {
  $('quality').textContent = `Detail: ${detailChoice[0].toUpperCase()}${detailChoice.slice(1)}`;
  if (!tiles) return;
  tiles.errorTarget = DETAIL[detailLevel()];
  tiles.lruCache.maxBytesSize = (touch ? 0.25 : 0.6) * 2 ** 30; tiles.lruCache.minBytesSize = tiles.lruCache.maxBytesSize * 0.75;
}
$('quality').onclick = () => {
  detailChoice = DETAIL_ORDER[(DETAIL_ORDER.indexOf(detailChoice) + 1) % DETAIL_ORDER.length];
  store.set('vitsim.real.detail', detailChoice); applyDetail();
};

// ---- the campus places (same local frame as the tiles after ReorientationPlugin) ---------------------------------
const data = await fetch('data/vit.json').then(r => r.json());
const [LAT0, LON0] = data.center;
const places = placeList(data.places || []);
for (const [i, p] of places.entries()) $('place').add(new Option(p.name, String(i)));

// ---- tiles ------------------------------------------------------------------------------------------------------
let tiles = null, failed = false;
function startTiles() {
  tiles = new TilesRenderer();
  tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }));
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath('vendor/three/addons/libs/draco/gltf/') }));
  tiles.registerPlugin(new TileCompressionPlugin());
  tiles.registerPlugin(new TilesFadePlugin());
  tiles.registerPlugin(new ReorientationPlugin({ lat: LAT0 * DEG, lon: LON0 * DEG, height: 0, recenter: true }));
  tiles.setCamera(camera);
  applyDetail(); resize();
  tiles.addEventListener('load-error', e => {
    const msg = String(e.error?.message || e.error || '');
    if (/40[13]|denied|key|forbidden/i.test(msg) || e.url?.includes('root.json')) {
      failed = true; store.set('vitsim.gmapsKey', '');
      showKeyBox(`Google refused the key (${msg.slice(0, 140)}). Check that the Map Tiles API is enabled, billing is on, and this site is allowed in the key's restrictions.`);
    }
  });
  scene.add(tiles.group);
}

function showKeyBox(err = '') { $('keybox').hidden = false; $('keyerr').textContent = err; status(''); }
$('keysave').onclick = () => {
  const k = pickKey({ query: $('keyin').value });
  if (!k) { $('keyerr').textContent = 'That does not look like a Google API key.'; return; }
  store.set('vitsim.gmapsKey', k); location.reload();
};

// ---- the player ---------------------------------------------------------------------------------------------------
const foot = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0), rc = new THREE.Raycaster();
rc.firstHitOnly = true;
let yaw = 0, pitch = -0.05, vy = 0, onGround = false, fly = false, flySpeed = 25, pending = null;

function hit(origin, dir, far) {
  rc.set(origin, dir); rc.far = far;
  const h = rc.intersectObject(tiles.group, true);
  return h.length ? h[0] : null;
}
const tmpO = new THREE.Vector3();
function groundAt(x, z, fromY) { const h = hit(tmpO.set(x, fromY, z), down, fromY + 3000); return h ? h.point.y : null; }

function goTo(p, look = null) {
  foot.set(p.x, 0, p.z); pending = { x: p.x, z: p.z, t: 0 };
  if (look != null) yaw = look;
  store.set('vitsim.real.at', JSON.stringify({ x: p.x, z: p.z }));
}
$('place').onchange = e => { goTo(places[+e.target.value]); e.target.blur(); };

// ---- input -----------------------------------------------------------------------------------------------------------
const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'KeyF') toggleFly();
  if (e.code === 'Space' && !fly && onGround) vy = JUMP;
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
$('c').addEventListener('click', () => { if (!touch && $('keybox').hidden) $('c').requestPointerLock?.(); });
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== $('c')) return;
  yaw -= e.movementX * 0.0022; pitch = Math.max(-1.45, Math.min(1.45, pitch - e.movementY * 0.0022));
});
addEventListener('wheel', e => { if (fly) flySpeed = Math.max(3, Math.min(400, flySpeed * (e.deltaY > 0 ? 0.85 : 1.18))); }, { passive: true });
function toggleFly() {
  fly = !fly; $('mode').setAttribute('aria-pressed', String(fly)); vy = 0;
  $('tup').hidden = $('tdown').hidden = !fly; $('tjump').hidden = fly;
}
$('mode').onclick = toggleFly;

// touch: left half is a stick, right half drags the view
const stick = { id: null, x0: 0, y0: 0, fwd: 0, right: 0 }, look = { id: null, x: 0, y: 0 };
const knob = $('knob');
$('stick').addEventListener('pointerdown', e => {
  stick.id = e.pointerId; stick.x0 = e.clientX; stick.y0 = e.clientY;
  knob.style.display = 'block'; knob.style.left = `${e.clientX}px`; knob.style.top = `${e.clientY - innerHeight * 0.45}px`;
  $('stick').setPointerCapture(e.pointerId);
});
$('stick').addEventListener('pointermove', e => {
  if (e.pointerId !== stick.id) return;
  const dx = (e.clientX - stick.x0) / 50, dy = (e.clientY - stick.y0) / 50, l = Math.max(1, Math.hypot(dx, dy));
  stick.right = dx / l; stick.fwd = -dy / l;
  knob.firstElementChild.style.transform = `translate(${stick.right * 32}px, ${-stick.fwd * 32}px)`;
});
const endStick = e => { if (e.pointerId !== stick.id) return; stick.id = null; stick.fwd = stick.right = 0; knob.style.display = 'none'; knob.firstElementChild.style.transform = ''; };
$('stick').addEventListener('pointerup', endStick); $('stick').addEventListener('pointercancel', endStick);
$('lookpad').addEventListener('pointerdown', e => { look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; $('lookpad').setPointerCapture(e.pointerId); });
$('lookpad').addEventListener('pointermove', e => {
  if (e.pointerId !== look.id) return;
  yaw -= (e.clientX - look.x) * 0.0055; pitch = Math.max(-1.45, Math.min(1.45, pitch - (e.clientY - look.y) * 0.0055));
  look.x = e.clientX; look.y = e.clientY;
});
$('lookpad').addEventListener('pointerup', () => { look.id = null; });
const hold = { up: false, down: false };
for (const [id, k] of [['tup', 'up'], ['tdown', 'down']]) {
  $(id).addEventListener('pointerdown', () => { hold[k] = true; }); $(id).addEventListener('pointerup', () => { hold[k] = false; });
  $(id).addEventListener('pointerleave', () => { hold[k] = false; });
}
$('tjump').addEventListener('pointerdown', () => { if (onGround) vy = JUMP; });

// ---- movement ---------------------------------------------------------------------------------------------------------
const chest = [0.7, 1.4], dirV = new THREE.Vector3();
function blocked(x, z, dx, dz, dist) {
  const l = Math.hypot(dx, dz); if (l < 1e-6) return false;
  dirV.set(dx / l, 0, dz / l);
  return chest.some(h => hit(tmpO.set(x, foot.y + h, z), dirV, dist + 0.35));
}

function move(dt) {
  const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + stick.fwd;
  const right = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + stick.right;
  if (fly) {
    const sp = flySpeed * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3 : 1);
    const f = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const up = (keys.has('Space') || hold.up ? 1 : 0) - (keys.has('KeyC') || keys.has('ControlLeft') || hold.down ? 1 : 0);
    foot.addScaledVector(f, Math.max(-1, Math.min(1, fwd)) * sp * dt).addScaledVector(r, Math.max(-1, Math.min(1, right)) * sp * dt);
    foot.y += up * sp * dt;
    return;
  }
  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') || Math.hypot(stick.fwd, stick.right) > 0.95) ? RUN : WALK;
  const [vx, vz] = groundVelocity(fwd, right, yaw, speed);
  // the ground here may still be refining from a coarse level of detail: rise onto it, never sink into it
  const here = groundAt(foot.x, foot.z, foot.y + 2.0);
  if (here != null && here > foot.y && here - foot.y < 6) { foot.y = here; vy = Math.max(vy, 0); }
  let nx = foot.x + vx * dt, nz = foot.z + vz * dt;
  if (vx || vz) {
    // slide along walls: try the full step, then each axis alone
    if (blocked(foot.x, foot.z, vx, vz, Math.hypot(vx, vz) * dt)) {
      if (!blocked(foot.x, foot.z, vx, 0, Math.abs(vx) * dt)) nz = foot.z;
      else if (!blocked(foot.x, foot.z, 0, vz, Math.abs(vz) * dt)) nx = foot.x;
      else { nx = foot.x; nz = foot.z; }
    }
  }
  const g = groundAt(nx, nz, foot.y + 2.0);
  const s = stepFoot({ foot: foot.y, vy, ground: g, dt });
  if (s.ok) { foot.x = nx; foot.z = nz; }
  foot.y = s.foot; vy = s.vy; onGround = s.onGround;
}

// ---- frame ------------------------------------------------------------------------------------------------------------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  if (tiles) tiles.setResolutionFromRenderer(camera, renderer);
}
addEventListener('resize', resize);

let last = performance.now(), attrT = 0;
function frame(now = performance.now()) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (tiles && !failed) {
    if (pending) {
      // waiting for the ground at a new spot: hover above it so its tiles load, then drop onto the surface
      pending.t += dt;
      const g = groundAt(pending.x, pending.z, 3000);
      camera.position.set(pending.x, (g ?? 0) + 140, pending.z + 160); camera.lookAt(pending.x, g ?? 0, pending.z);
      if (g != null && pending.t > 1.2 && tiles.loadProgress > 0.98) { foot.set(pending.x, g, pending.z); vy = 0; pending = null; status(''); }
      else status(`Loading the real campus… ${Math.round((tiles.loadProgress || 0) * 100)}%`);
    } else {
      move(dt);
      camera.position.set(foot.x, foot.y + (fly ? 0 : EYE), foot.z);
      camera.rotation.set(pitch, yaw, 0);
    }
    camera.updateMatrixWorld();
    tiles.update();
    if ((attrT -= dt) <= 0) {
      attrT = 1;
      const a = tiles.getAttributions().filter(x => x.type === 'string').map(x => x.value);
      $('attrtext').textContent = [...new Set(a)].join(' · ');
    }
  }
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(frame);

// ---- start ------------------------------------------------------------------------------------------------------------
resize();
if (!key) showKeyBox();
else {
  startTiles();
  const saved = (() => { try { return JSON.parse(store.get('vitsim.real.at')); } catch { return null; } })();
  const at = qs.get('at') && places.find(p => p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').includes(qs.get('at')));
  const gate = places.find(p => /main gate/i.test(p.name)) || places[0];
  goTo(at || saved || gate);
  if (at || gate) $('place').value = String(places.indexOf(at || gate));
}

// debug handle for tests (?debug): the loop keeps running; tests read state and step nothing themselves
if (qs.has('debug')) window.realkit = {
  THREE, scene, camera, renderer, get tiles() { return tiles; }, foot, places, goTo,
  look(y, p) { yaw = y; pitch = p; }, get pending() { return pending; }, get fly() { return fly; }, toggleFly,
  stats() {
    let meshes = 0, tris = 0;
    tiles?.group.traverse(o => { if (o.isMesh && o.visible) { meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; } });
    return { meshes, tris: Math.round(tris), progress: tiles?.loadProgress, calls: renderer.info.render.calls, failed };
  },
};

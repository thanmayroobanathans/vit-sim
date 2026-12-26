// map.js: the minimap and the full map, both drawn from one canvas painted once from the map data.
//
// - paintWorld(): land cover, paths and building footprints at ~1 px per metre, in the map palette. Tier 1
//   landmarks are filled with the accent colour.
// - Minimap: each frame (at most 10 Hz) blits a crop rotated so the camera's forward is up, plus the player arrow
//   and a north tick. No per-frame allocation. setTarget({ x, z }) adds a Class Dash marker (on the rim when far).
// - Full map: north up; drag to pan, wheel or pinch to zoom, tap anywhere to fast-travel there; a search box lists
//   every named place (places.js) and a tap on a result travels to it.
import { toPts } from './geom.js';
import { addGateSpots } from './boundary-core.js';

const MAP = { ground: '#d3c49a', grass: '#b6b878', park: '#a9b46e', wood: '#8e9b5e', pitch: '#bcc07a', paving: '#d8cfbe',
  water: '#6fa3b3', rail: '#4d4640', road: '#8a8378', path: '#efe6d3', steps: '#e2d8c4', walk: '#e4dccb', building: '#8a7a66', edge: '#5e5244', hero: '#ff7a2f',
  route: '#ffd24a' };

function paintWorld(data, t, heroIds) {
  const W = t.dx * (t.nx - 1), D = t.dz * (t.nz - 1), s = Math.min(1, 2400 / Math.max(W, D));
  const c = document.createElement('canvas'); c.width = Math.ceil(W * s); c.height = Math.ceil(D * s);
  const g = c.getContext('2d'), X = x => (x - t.x0) * s, Z = z => (z - t.z0) * s;
  const ring = r => { g.moveTo(X(r[0][0]), Z(r[0][1])); for (const p of r) g.lineTo(X(p[0]), Z(p[1])); g.closePath(); };
  g.fillStyle = MAP.ground; g.fillRect(0, 0, c.width, c.height);
  for (const k of ['grass', 'park', 'wood', 'pitch', 'paving', 'water']) {
    g.fillStyle = MAP[k];
    for (const a of data.areas) if (a.k === k) { g.beginPath(); a.rings.map(toPts).forEach(ring); g.fill('evenodd'); }
  }
  g.lineCap = g.lineJoin = 'round';
  for (const k of ['rail', 'walk', 'road', 'path', 'steps']) { // inferred walks (k 'walk') under the mapped ways
    g.strokeStyle = MAP[k];
    for (const p of data.paths) if (p.k === k) {
      const pts = toPts(p.p); g.lineWidth = Math.max(1, p.w * s);
      g.beginPath(); g.moveTo(X(pts[0][0]), Z(pts[0][1])); for (const q of pts) g.lineTo(X(q[0]), Z(q[1])); g.stroke();
    }
  }
  g.lineWidth = 1; g.strokeStyle = MAP.edge;
  for (const b of data.buildings) {
    g.fillStyle = heroIds.has(b.id) ? MAP.hero : MAP.building;
    g.beginPath(); b.rings.map(toPts).forEach(ring); g.fill('evenodd'); g.stroke();
  }
  return { canvas: c, x0: t.x0, z0: t.z0, W, D };
}

function arrow(g, x, y, angle, size, fill) {
  g.save(); g.translate(x, y); g.rotate(angle);
  g.beginPath(); g.moveTo(0, -size); g.lineTo(size * 0.7, size * 0.75); g.lineTo(0, size * 0.35); g.lineTo(-size * 0.7, size * 0.75); g.closePath();
  g.fillStyle = fill; g.fill(); g.lineWidth = 2; g.strokeStyle = '#1a1410'; g.stroke(); g.restore();
}

// els: { mini (canvas), full (overlay root), fullCanvas, search (input), results (list) }
// player: { pos, state: { yaw, camYaw } }; places: buildPlaces(); travel(x, z, place?) moves the player.
// onRoute(place), when given, adds a walk button to every search result (route.js shows the way there).
export function createMaps({ data, places, player, travel, els, onRoute = null }) {
  addGateSpots(places, data.gates); // compound-wall gates as named spots (boundary-core.js), searchable on the map
  const hero = new Set(places.list.filter(p => p.tier === 1).map(p => p.id));
  const world = paintWorld(data, data.terrain, hero);
  const dpr = () => Math.min(devicePixelRatio || 1, 2);

  // ---- minimap
  const mini = els.mini, mg = mini.getContext('2d'), RANGE = 220; // metres from centre to edge
  let miniAt = 0, target = null, route = null; // route: { pts: [[x, z], ...], dest: { x, z } } from route.js
  const routeLine = (g, w) => { // the route polyline in world units (call inside the world transform)
    g.beginPath(); g.moveTo(route.pts[0][0], route.pts[0][1]); for (const p of route.pts) g.lineTo(p[0], p[1]);
    g.lineCap = g.lineJoin = 'round'; g.lineWidth = w * 1.9; g.strokeStyle = '#1a1410'; g.stroke(); g.lineWidth = w; g.strokeStyle = MAP.route; g.stroke();
  };
  function drawMini(now) {
    if (now - miniAt < 100) return; miniAt = now;
    const css = mini.clientWidth || 150, px = Math.round(css * dpr());
    if (mini.width !== px) mini.width = mini.height = px;
    const c = px / 2, s = c / RANGE, a = player.state.camYaw;
    mg.setTransform(1, 0, 0, 1, 0, 0); mg.fillStyle = MAP.ground; mg.fillRect(0, 0, px, px);
    mg.save(); mg.translate(c, c); mg.rotate(a); mg.scale(s, s); mg.translate(-player.pos.x, -player.pos.z);
    mg.drawImage(world.canvas, world.x0, world.z0, world.W, world.D); if (route) routeLine(mg, 2.2 * dpr() / s); mg.restore();
    if (route?.dest) { // the destination: a ring when in range, else an arrow on the rim pointing at it
      const dx = (route.dest.x - player.pos.x) * s, dz = (route.dest.z - player.pos.z) * s;
      const tx = dx * Math.cos(a) - dz * Math.sin(a), ty = dx * Math.sin(a) + dz * Math.cos(a), r = Math.hypot(tx, ty), lim = c * 0.8;
      if (r > lim) arrow(mg, c + tx * lim / r, c + ty * lim / r, Math.atan2(tx, -ty), px * 0.075, MAP.route);
      else { mg.beginPath(); mg.arc(c + tx, c + ty, px * 0.04, 0, Math.PI * 2); mg.lineWidth = px * 0.025; mg.strokeStyle = MAP.route; mg.stroke(); }
    }
    if (target) { // rotate like the crop: forward is up
      const dx = (target.x - player.pos.x) * s, dz = (target.z - player.pos.z) * s;
      let tx = dx * Math.cos(a) - dz * Math.sin(a), ty = dx * Math.sin(a) + dz * Math.cos(a);
      const r = Math.hypot(tx, ty), lim = c * 0.84; if (r > lim) { tx *= lim / r; ty *= lim / r; }
      mg.beginPath(); mg.arc(c + tx, c + ty, px * 0.055, 0, Math.PI * 2); mg.fillStyle = '#ffd24a'; mg.fill();
      mg.lineWidth = px * 0.015; mg.strokeStyle = '#1a0f06'; mg.stroke();
    }
    arrow(mg, c, c, a - player.state.yaw, px * 0.07, MAP.hero);
    mg.font = `600 ${Math.round(px * 0.09)}px system-ui, sans-serif`; mg.textAlign = 'center'; mg.textBaseline = 'middle';
    mg.fillStyle = '#fff5ea'; mg.fillText('N', c + Math.sin(a) * c * 0.82, c - Math.cos(a) * c * 0.82);
  }

  // ---- full map
  const fc = els.fullCanvas, fg = fc.getContext('2d'), view = { cx: 0, cz: 0, s: 0.5 };
  let open = false, pin = null;
  const size = () => { const w = fc.clientWidth, h = fc.clientHeight; fc.width = Math.round(w * dpr()); fc.height = Math.round(h * dpr()); return [w, h]; };
  const toWorld = (sx, sy) => { const r = fc.getBoundingClientRect(); return [view.cx + (sx - r.left - r.width / 2) / view.s, view.cz + (sy - r.top - r.height / 2) / view.s]; };
  function drawFull() {
    if (!open) return;
    const [w, h] = size(), k = dpr();
    fg.setTransform(k, 0, 0, k, 0, 0); fg.fillStyle = '#2a241d'; fg.fillRect(0, 0, w, h);
    fg.save(); fg.translate(w / 2, h / 2); fg.scale(view.s, view.s); fg.translate(-view.cx, -view.cz);
    fg.drawImage(world.canvas, world.x0, world.z0, world.W, world.D); if (route) routeLine(fg, 3.5 / view.s); fg.restore();
    const S = (x, z) => [w / 2 + (x - view.cx) * view.s, h / 2 + (z - view.cz) * view.s];
    fg.textAlign = 'center'; fg.textBaseline = 'bottom';
    const taken = []; // label boxes already drawn: a label that would overlap one is skipped (tier 1 draws first)
    for (const p of places.labels) {
      const show = p.tier === 1 || view.s >= 1.4 || (p.tier === 2 && view.s >= 0.8);
      if (!show) continue;
      const [x, y] = S(p.x, p.z);
      if (x < -50 || y < -20 || x > w + 50 || y > h + 20) continue;
      fg.fillStyle = p.tier === 1 ? MAP.hero : '#fff5ea'; fg.beginPath(); fg.arc(x, y, p.tier === 1 ? 4 : 2.5, 0, 7); fg.fill();
      fg.font = `${p.tier === 1 ? 600 : 500} ${p.tier === 1 ? 13 : 11}px system-ui, sans-serif`;
      const tw = fg.measureText(p.name).width, box = [x - tw / 2 - 2, y - 21, x + tw / 2 + 2, y - 3];
      if (taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      fg.lineWidth = 3; fg.strokeStyle = 'rgba(20,16,12,.85)'; fg.strokeText(p.name, x, y - 5); fg.fillStyle = '#fff5ea'; fg.fillText(p.name, x, y - 5);
    }
    if (pin) { const [x, y] = S(pin.x, pin.z); fg.fillStyle = MAP.hero; fg.beginPath(); fg.arc(x, y, 8, 0, 7); fg.fill(); }
    const [px, py] = S(player.pos.x, player.pos.z);
    arrow(fg, px, py, -player.state.yaw, 11, '#fff5ea');
  }
  function show(on) {
    open = on; els.full.hidden = !on;
    if (on) {
      const [w, h] = [fc.clientWidth, fc.clientHeight];
      view.cx = player.pos.x; view.cz = player.pos.z; view.s = Math.max(0.25, Math.min(w / world.W, h / world.D) * 1.6);
      list(''); els.search.value = ''; drawFull();
    }
  }
  function list(q) {
    els.results.replaceChildren(...places.search(q).map(p => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.innerHTML = `<span class="r-name"></span><span class="r-kind"></span>`;
      b.querySelector('.r-name').textContent = p.name; b.querySelector('.r-kind').textContent = p.tier === 1 ? 'landmark' : p.kind;
      b.addEventListener('click', () => { show(false); travel(p.x, p.z, p); });
      b.addEventListener('pointerenter', () => { pin = p; drawFull(); });
      li.append(b);
      if (onRoute) { // walk there: the route on the ground instead of fast travel
        const w = document.createElement('button'); w.className = 'r-go'; w.textContent = 'Walk'; w.setAttribute('aria-label', `Show the walking route to ${p.name}`);
        w.addEventListener('click', () => { show(false); onRoute(p); }); li.append(w);
      }
      return li;
    }));
  }
  els.search.addEventListener('input', () => list(els.search.value));
  els.search.addEventListener('keydown', e => { if (e.key === 'Enter') els.results.querySelector('button')?.click(); if (e.key === 'Escape') show(false); });

  // pan, pinch, wheel, tap-to-travel
  const ptrs = new Map(); let downAt = 0, moved = 0, pinch = 0;
  fc.addEventListener('pointerdown', e => { fc.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); downAt = performance.now(); moved = 0; pinch = 0; });
  fc.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1]; ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 1) { view.cx -= dx / view.s; view.cz -= dy / view.s; moved += Math.abs(dx) + Math.abs(dy); }
    else { const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch); pinch = d; moved = 99; }
    drawFull();
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (e.type === 'pointerup' && ptrs.size === 0 && moved < 8 && performance.now() - downAt < 500) {
      const [x, z] = toWorld(e.clientX, e.clientY);
      if (x > world.x0 && z > world.z0 && x < world.x0 + world.W && z < world.z0 + world.D) { show(false); travel(x, z, places.at(x, z)); }
    }
    pinch = 0;
  };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) fc.addEventListener(t, up);
  const zoom = f => { view.s = Math.min(6, Math.max(0.15, view.s * f)); };
  fc.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0015)); drawFull(); }, { passive: false });
  addEventListener('resize', drawFull);

  return { drawMini, show, toggle: () => show(!open), isOpen: () => open, world, setTarget: t => { target = t; miniAt = 0; },
    setRoute: (pts, dest) => { route = pts ? { pts, dest } : null; miniAt = 0; } };
}

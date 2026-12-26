// route.js: "Go to". The player picks a place (the map's search list has a walk button on every row) and a glowing
// ribbon of arrows on the ground shows the shortest walk along the real network (route-core.js: roads, mapped paths,
// steps and the inferred door/plinth/gap walks) from the player to the place's door. It re-routes when the player
// strays more than 7 m, shows the place and the distance left under the minimap, draws the route and an arrow to the
// destination on the minimap, and clears on arrival (within 4 m of the door, or inside the building).
//
// Cost: one mesh, one draw call, <= 2 triangles per 1.5 m of route. Its buffers are rebuilt only when the route
// changes; walking along it only moves a uniform (the walked part fades out). The network is built on the first request
// (about 0.3 s on a desktop), not at load.
//
//   const route = createRoute({ THREE, data, heightAt, buildings, places, player, maps, interiors, els })
//   scene.add(route.group); route.go(place) / route.clear(); route.update(dt) each frame; route.stats
import { walkNet, pathSegs, doorsOf, createRouter, project } from './route-core.js';
import { toPts, inside } from './geom.js';

const MAX_PTS = 6000, STEP = 1.5, WIDTH = 0.9, LIFT = 0.17, OFF = 7, ARRIVE = 4;

const VERT = `
  attribute float aAlong; attribute float aSide;
  varying float vAlong; varying float vSide; varying float vDist;
  void main() {
    vAlong = aAlong; vSide = aSide;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = `
  uniform float uTime; uniform float uDone; uniform float uTotal;
  varying float vAlong; varying float vSide; varying float vDist;
  void main() {
    float s = abs(vSide);
    // chevrons every 2.4 m pointing the way (+along), sliding forward
    float f = fract((vAlong - s * 0.7 - uTime * 2.2) / 2.4);
    float chev = smoothstep(0.0, 0.05, f) * (1.0 - smoothstep(0.26, 0.32, f));
    float rim = smoothstep(0.72, 0.86, s);
    vec3 col = mix(vec3(0.04, 0.42, 0.52), vec3(1.6, 1.35, 0.55), chev);  // teal band, warm gold arrows (glow on High)
    col = mix(col, vec3(0.9, 1.0, 1.0), rim * 0.75);                      // a bright edge reads on dark roads and pale paving
    float a = (1.0 - smoothstep(0.93, 1.0, s)) * mix(0.62, 0.96, max(chev, rim));
    a *= smoothstep(uDone - 3.0, uDone + 0.5, vAlong);                    // the part already walked fades away
    a *= 1.0 - smoothstep(uTotal - 0.6, uTotal, vAlong) * 0.6;
    a *= 1.0 - smoothstep(350.0, 600.0, vDist);
    gl_FragColor = vec4(col, a);
  }`;

export function createRoute({ THREE, data, heightAt, buildings, places, player, maps, interiors, els }) {
  const stats = { active: false, to: '', len: 0, left: 0, reroutes: 0, pts: 0, triangles: 0, netMs: 0, nodes: 0 };
  // ---- the ribbon: preallocated buffers, a draw range
  const pos = new Float32Array(MAX_PTS * 2 * 3), along = new Float32Array(MAX_PTS * 2), side = new Float32Array(MAX_PTS * 2);
  const idx = new Uint32Array((MAX_PTS - 1) * 6);
  for (let i = 0; i < MAX_PTS - 1; i++) { const a = i * 2; idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6); }
  for (let i = 0; i < MAX_PTS; i++) { side[i * 2] = -1; side[i * 2 + 1] = 1; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const uni = { uTime: { value: 0 }, uDone: { value: 0 }, uTotal: { value: 0 } };
  const mat = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'route'; mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.visible = false;
  const group = new THREE.Group(); group.name = 'route'; group.add(mesh);

  // ---- the network, on first use
  let router = null, segs = null;
  const solid = (x, z) => buildings.grid.at(x, z).some(b => inside(b.rings, x, z));
  const water = (data.areas || []).filter(a => a.k === 'water').map(a => a.rings.map(toPts));
  const rails = [];
  for (const p of data.paths) if (p.k === 'rail') for (let i = 2; i < p.p.length; i += 2) rails.push([p.p[i - 2], p.p[i - 1], p.p[i], p.p[i + 1]]);
  const nearRail = (x, z) => rails.some(([ax, az, bx, bz]) => {
    if (x < Math.min(ax, bx) - 4 || x > Math.max(ax, bx) + 4 || z < Math.min(az, bz) - 4 || z > Math.max(az, bz) + 4) return false;
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    return Math.hypot(ax + dx * t - x, az + dz * t - z) < 3.5;
  });
  const open = (x0, z0, x1, z1) => {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2);
    for (let i = 1; i < n; i++) { const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; if (solid(x, z) || nearRail(x, z) || water.some(r => inside(r, x, z))) return false; }
    return true;
  };
  function ensure() {
    if (router) return router;
    const t0 = performance.now();
    const net = walkNet(data.paths, { solid, open });
    router = createRouter(net); segs = pathSegs(data.paths);
    stats.netMs = Math.round(performance.now() - t0); stats.nodes = net.n;
    return router;
  }

  // ---- where a place's route ends: its building's doors, else its outline or point
  const byId = new Map(data.buildings.map(b => [b.id, b]));
  function goalPoints(p) {
    const b = byId.get(p.id);
    if (b) { const d = doorsOf(b.rings.map(toPts), segs); if (d.length) return { pts: d, building: b.id }; }
    if (p.rings) { // an area (a ground, a lawn): its outline every 6 m
      const out = [], r = p.rings[0];
      for (let i = 0; i < r.length; i++) { const a = r[i], c = r[(i + 1) % r.length], n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 6)); for (let k = 0; k < n; k++) out.push([a[0] + (c[0] - a[0]) * k / n, a[1] + (c[1] - a[1]) * k / n]); }
      return { pts: out.slice(0, 120), building: null };
    }
    return { pts: [[p.x, p.z]], building: null };
  }

  // ---- state
  let dest = null, cur = null, offFor = 0, hudAt = 0, doneAt = 0, arrivedTimer = 0;
  function build(r) {
    // resample every <= 1.5 m so the ribbon follows the ground; miter by the mean of the two segment directions
    const P = r.pts, out = [], acc = [];
    let u = 0;
    for (let i = 0; i < P.length; i++) {
      if (i) {
        const [ax, az] = P[i - 1], [bx, bz] = P[i], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / STEP));
        for (let k = 1; k <= n; k++) { out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]); acc.push(u + L * k / n); }
        u += L;
      } else { out.push(P[0]); acc.push(0); }
    }
    const n = Math.min(out.length, MAX_PTS);
    for (let i = 0; i < n; i++) {
      const a = out[Math.max(0, i - 1)], b = out[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const [x, z] = out[i], hx = -tz * WIDTH / 2, hz = tx * WIDTH / 2;
      const y0 = heightAt(x - hx, z - hz) + LIFT, y1 = heightAt(x + hx, z + hz) + LIFT;
      pos.set([x - hx, y0, z - hz, x + hx, y1, z + hz], i * 6);
      along[i * 2] = along[i * 2 + 1] = acc[i];
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.aAlong.needsUpdate = true;
    geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    uni.uTotal.value = u; mesh.visible = n > 1;
    stats.pts = n; stats.triangles = Math.max(0, n - 1) * 2;
    maps.setRoute?.(r.pts, dest && { x: r.door[0], z: r.door[1] });
  }
  function reroute() {
    const r = router.from(player.pos.x, player.pos.z);
    if (!r) { chip(`No walking route to ${dest.name}`, ''); return false; }
    cur = r; uni.uDone.value = 0; stats.len = Math.round(r.len); stats.reroutes++; build(r);
    return true;
  }
  function chip(name, dist) {
    if (!els.chip) return;
    els.chip.hidden = false; els.name.textContent = name; els.dist.textContent = dist;
  }
  function go(p) {
    if (!p) return false;
    ensure();
    const g = goalPoints(p);
    dest = { ...p, building: g.building };
    stats.reroutes = -1;
    if (!router.setGoal(g.pts)) { chip(`No walking route to ${p.name}`, ''); cur = null; mesh.visible = false; return false; }
    stats.active = true; stats.to = p.name; clearTimeout(arrivedTimer);
    const ok = reroute();
    if (ok) chip(p.name, fmt(cur.len));
    return ok;
  }
  function clear(msg = '') {
    dest = null; cur = null; mesh.visible = false; geo.setDrawRange(0, 0); stats.active = false; stats.to = ''; stats.left = 0;
    maps.setRoute?.(null, null);
    if (els.chip) {
      if (msg) { chip(msg, ''); arrivedTimer = setTimeout(() => { els.chip.hidden = true; }, 3000); } else els.chip.hidden = true;
    }
  }
  const fmt = m => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(1, Math.round(m / 5) * 5)} m`);

  function update(dt) {
    uni.uTime.value = (uni.uTime.value + dt) % 1000;
    if (!dest || !cur) return;
    const now = performance.now();
    if (now - doneAt < 100) return; doneAt = now;
    const { x, z } = player.pos, pr = project(cur, x, z);
    const door = cur.door, atDoor = Math.hypot(door[0] - x, door[1] - z) < ARRIVE;
    const inIt = dest.building && interiors?.insideOf?.(x, z) === dest.building;
    if (atDoor || inIt || cur.len - pr.along < 2.5) { clear(`Arrived: ${dest.name}`); return; }
    if (pr.d > OFF) { offFor += 0.1; if (offFor > 0.4) { offFor = 0; reroute(); return; } } else offFor = 0;
    uni.uDone.value = Math.max(uni.uDone.value, pr.along);
    stats.left = Math.round(cur.len - pr.along);
    if (now - hudAt > 250) { hudAt = now; chip(dest.name, fmt(stats.left)); }
  }
  els.close?.addEventListener('click', () => clear());
  return { group, go, clear, update, stats, get route() { return cur; }, get dest() { return dest; } };
}

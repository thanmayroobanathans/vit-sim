// props.js: owned by the props agent (look pass, wave 1). Contract with main.js, which must not change:
//   buildProps({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
// group is added to the scene once; update runs every frame after the player moves.
//
// Street furniture from data/<name>-props.json (tools/bake_props.py: real OSM nodes plus INFERRED lamps, benches and
// bins where OSM maps none; `stats.counts` keeps the two apart). Four draw calls, one shared material for the solids:
//   1. tall street lamps   InstancedMesh, only the nearest few hundred (re-picked when the camera moves 15 m)
//   2. garden lamps        the same, shorter radius
//   3. everything else     benches, bins, racks, bollards and name signs merged into one static mesh; sign names
//                          come from one canvas text atlas sampled by the same material (no per-sign materials)
//   4. lamp light pools    one static mesh of small terrain-hugging discs, additive, drawn only at night
// Lamp heads glow after fog (like buildings.js windows), scaled by uNight.
//
// No static imports, so the pure helpers below run under `node --test`; three.js comes in through ctx and look.js is
// loaded with the data.

const SIGN_W = 2.0, SIGN_H = 0.8, SIGN_Y = 0.55; // board size and bottom edge (m)
const RANGE = { low: { lamp: [260, 140], garden: [110, 70] }, high: { lamp: [650, 500], garden: [260, 260] } }; // [radius m, max]
const COLORS = { pole: '#8a8f94', head: '#3f4347', lens: '#f2ead8', concrete: '#c4b8a2', post: '#39463f',
  wood: '#8a6545', frame: '#55585c', bin: '#3e6a4c', board: '#1e3554', ink: '#f6eedc', lamp: '#ffcf8a', pool: '#ffb45e' };

// ---- pure helpers (tested in tests/props.test.mjs) ----------------------------------------------------------------

// Indices of the rows (flat [x, z, yaw, ...]) within r metres of (cx, cz), nearest first, at most max.
export function nearest(rows, cx, cz, r, max) {
  const hits = [];
  for (let i = 0; i < rows.length; i += 3) {
    const d = (rows[i] - cx) ** 2 + (rows[i + 1] - cz) ** 2;
    if (d < r * r) hits.push([d, i / 3]);
  }
  return hits.sort((a, b) => a[0] - b[0]).slice(0, max).map(h => h[1]);
}

// The solids the player and balls bump into (colliders.js shapes; its yaw turns the other way from three's rotation.y),
// sized from models() below: lamp plinth, garden post, bench, bin, cycle rack, bollard, name sign. top: height (m)
// above the ground, so a jump can clear the low ones.
export function propSolids(rows, signs = []) {
  const out = [], each = (kind, f) => { const r = rows[kind] || []; for (let i = 0; i < r.length; i += 3) out.push(f(r[i], r[i + 1], r[i + 2])); };
  each('lamp', (x, z) => ({ t: 'circle', x, z, r: 0.2, tag: 'lamp' }));
  each('garden', (x, z) => ({ t: 'circle', x, z, r: 0.08, top: 1.1, tag: 'lamp' }));
  each('bench', (x, z, yaw) => ({ t: 'box', x, z, hx: 0.92, hz: 0.25, yaw: -yaw, top: 0.88, tag: 'bench' }));
  each('bin', (x, z) => ({ t: 'circle', x, z, r: 0.25, top: 0.84, tag: 'bin' }));
  each('rack', (x, z, yaw) => ({ t: 'box', x, z, hx: 1.52, hz: 0.05, yaw: -yaw, top: 0.8, tag: 'rack' }));
  each('bollard', (x, z) => ({ t: 'circle', x, z, r: 0.11, top: 0.8, tag: 'bollard' }));
  for (const s of signs) out.push({ t: 'box', x: s.x, z: s.z, hx: (SIGN_W + 0.3) / 2, hz: 0.18, yaw: -s.r, top: SIGN_Y + SIGN_H, tag: 'sign' });
  return out;
}

// Text atlas grid for n names: cells of cw x ch pixels, as many columns as fit in maxW. uv(i) = [u0, v0, u1, v1]
// for a texture with flipY (v = 1 is the canvas top), inset by `pad` pixels so mipmaps do not bleed between cells.
export function atlasLayout(n, cw, ch, maxW = 2048, pad = 2) {
  const cols = Math.max(1, Math.min(n, Math.floor(maxW / cw))), rows = Math.max(1, Math.ceil(n / cols));
  const width = cols * cw, height = rows * ch;
  const cell = i => [(i % cols) * cw, Math.floor(i / cols) * ch];
  const uv = i => { const [x, y] = cell(i);
    return [(x + pad) / width, 1 - (y + ch - pad) / height, (x + cw - pad) / width, 1 - (y + pad) / height]; };
  return { cols, rows, width, height, cell, uv };
}

// A sign's lines: "SJT · Silver Jubilee Tower" -> big code + full name; a long plain name wraps at the middle space.
export function signLines(name) {
  const [code, ...rest] = name.split(' · ');
  if (rest.length) return { big: code, small: rest.join(' · ') };
  if (name.length <= 18) return { big: name, small: '' };
  const mid = name.length / 2, spaces = [...name.matchAll(/ /g)].map(m => m.index);
  if (!spaces.length) return { big: name, small: '' };
  const cut = spaces.reduce((a, b) => Math.abs(b - mid) < Math.abs(a - mid) ? b : a);
  return { lines: [name.slice(0, cut), name.slice(cut + 1)] };
}

// ---- models ---------------------------------------------------------------------------------------------------------

function kit(THREE, paint) {
  const part = (geo, hex, x, y, z, { glow = 0, text = 0, ry = 0 } = {}) => {
    const g = (geo.index ? geo.toNonIndexed() : geo);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z); paint(g, hex);
    const n = g.attributes.position.count;
    g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n).fill(glow), 1));
    g.setAttribute('aText', new THREE.BufferAttribute(new Float32Array(n).fill(text), 1));
    return g;
  };
  const box = (w, h, d, hex, x, y, z, o) => part(new THREE.BoxGeometry(w, h, d), hex, x, y + h / 2, z, o);
  const cyl = (rt, rb, h, seg, hex, x, y, z, o) => part(new THREE.CylinderGeometry(rt, rb, h, seg, 1, true), hex, x, y + h / 2, z, o);
  return { box, cyl, plane: (w, h, hex, x, y, z, o) => part(new THREE.PlaneGeometry(w, h), hex, x, y, z, o) };
}

// Concatenate non-indexed geometries that share the attribute set (position, normal, color, uv, aGlow, aText).
function concat(THREE, geos) {
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['aGlow', 1], ['aText', 1]]) {
    const total = geos.reduce((s, g) => s + g.attributes[name].array.length, 0), a = new Float32Array(total);
    let o = 0; for (const g of geos) { a.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(a, size));
  }
  return out;
}

// Each model's front faces local +z. Low-poly: 6-sided poles, boxes, no caps that never show.
function models(THREE, paint) {
  const { box, cyl, plane } = kit(THREE, paint), C = COLORS, cat = gs => concat(THREE, gs);
  return {
    // VIT-style road light: tall slim pole on a plinth, a short arm over the road, a flat LED head
    lamp: cat([box(0.36, 0.5, 0.36, C.concrete, 0, 0, 0), cyl(0.06, 0.09, 7.6, 6, C.pole, 0, 0.5, 0),
      box(0.08, 0.08, 1.3, C.pole, 0, 7.95, 0.6), box(0.32, 0.12, 0.7, C.head, 0, 7.9, 1.45),
      box(0.26, 0.03, 0.58, C.lens, 0, 7.88, 1.45, { glow: 1 })]),
    // short garden lamp: dark post, glowing drum, little hat
    garden: cat([cyl(0.06, 0.07, 0.8, 6, C.post, 0, 0, 0), cyl(0.11, 0.11, 0.22, 6, C.lens, 0, 0.8, 0, { glow: 1 }),
      cyl(0.02, 0.17, 0.1, 6, C.post, 0, 1.02, 0)]),
    bench: cat([box(1.8, 0.06, 0.46, C.wood, 0, 0.42, 0), box(1.8, 0.3, 0.05, C.wood, 0, 0.58, -0.22),
      box(0.07, 0.42, 0.42, C.frame, -0.75, 0, 0), box(0.07, 0.42, 0.42, C.frame, 0.75, 0, 0)]),
    bin: cat([cyl(0.24, 0.21, 0.78, 6, C.bin, 0, 0, 0), cyl(0.25, 0.25, 0.06, 6, C.frame, 0, 0.78, 0)]),
    // five hoops on a rail, 3 m long, along local x
    rack: cat([box(3.0, 0.05, 0.06, C.frame, 0, 0, 0), ...[-1.2, -0.6, 0, 0.6, 1.2].flatMap(x => [
      box(0.05, 0.75, 0.05, C.frame, x - 0.3, 0, 0), box(0.05, 0.75, 0.05, C.frame, x + 0.3, 0, 0), box(0.65, 0.05, 0.05, C.frame, x, 0.75, 0)])]),
    bollard: cat([cyl(0.1, 0.11, 0.8, 6, C.concrete, 0, 0, 0), cyl(0.105, 0.105, 0.08, 6, C.lamp, 0, 0.62, 0)]),
    // name sign: plinth, two posts, a board; text quads on both faces (aText 1: uv into the atlas cell)
    sign: cat([box(SIGN_W + 0.3, 0.15, 0.35, C.concrete, 0, 0, 0), box(0.08, SIGN_Y, 0.08, C.frame, -SIGN_W * 0.38, 0.1, 0),
      box(0.08, SIGN_Y, 0.08, C.frame, SIGN_W * 0.38, 0.1, 0), box(SIGN_W, SIGN_H, 0.08, C.board, 0, SIGN_Y, 0),
      plane(SIGN_W - 0.1, SIGN_H - 0.1, C.board, 0, SIGN_Y + SIGN_H / 2, 0.042, { text: 1 }),
      plane(SIGN_W - 0.1, SIGN_H - 0.1, C.board, 0, SIGN_Y + SIGN_H / 2, -0.042, { text: 1, ry: Math.PI })]),
  };
}

// The name atlas: white text on transparent; the shader tints it with uInk.
function textAtlas(THREE, names, preset) {
  const [cw, ch] = preset === 'low' ? [256, 64] : [384, 96];
  const L = atlasLayout(names.length, cw, ch), canvas = document.createElement('canvas');
  canvas.width = L.width; canvas.height = L.height;
  const g = canvas.getContext('2d'), font = (px, w = 700) => `${w} ${px}px system-ui, "Segoe UI", Roboto, sans-serif`;
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const fit = (s, px, w) => { g.font = font(px, w); const k = Math.min(1, cw * 0.9 / g.measureText(s).width); g.font = font(Math.floor(px * k), w); };
  names.forEach((name, i) => {
    const [x, y] = L.cell(i), cx = x + cw / 2, l = signLines(name);
    if (l.lines) l.lines.forEach((s, k) => { fit(s, ch * 0.34); g.fillText(s, cx, y + ch * (0.32 + k * 0.38)); });
    else if (l.small) { fit(l.big, ch * 0.46); g.fillText(l.big, cx, y + ch * 0.36); fit(l.small, ch * 0.22, 600); g.fillText(l.small, cx, y + ch * 0.76); }
    else { fit(l.big, ch * 0.42); g.fillText(l.big, cx, y + ch * 0.52); }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex, L };
}

// ---- materials ------------------------------------------------------------------------------------------------------

function propMaterial(THREE, look, atlas) {
  const { U, LIGHT, FOG } = look;
  return new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: { ...U, uAtlas: { value: atlas }, uInk: { value: new THREE.Color(COLORS.ink) }, uLamp: { value: new THREE.Color(COLORS.lamp) } },
    vertexShader: /* glsl */`
      attribute float aGlow, aText;
      varying vec3 vCol, vN, vWorld; varying vec2 vUv; varying float vGlow, vText;
      void main() {
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
        m = m * instanceMatrix;
        #endif
        vCol = color; vUv = uv; vGlow = aGlow; vText = aText;
        vec4 wp = m * vec4(position, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}
      uniform sampler2D uAtlas; uniform vec3 uInk, uLamp; uniform float uNight;
      varying vec3 vCol, vN, vWorld; varying vec2 vUv; varying float vGlow, vText;
      void main() {
        vec3 nn = normalize(vN);
        float ink = texture2D(uAtlas, vUv).a * vText; // sampled everywhere (uniform control flow), used on sign faces
        vec3 col = mix(vCol, uInk, ink);
        float fade = clamp(1.0 - length(vWorld - cameraPosition) / 2500.0, 0.25, 1.0); // lamps survive the fog
        vec3 emit = (uLamp * vGlow * 2.6 + uInk * ink * 0.35) * uNight * fade;          // heads and (backlit) names
        gl_FragColor = vec4(fog(twoTone(col, nn, shadowAt(vWorld + nn * 0.12)), vWorld) + emit, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// Light pools and halos, one additive mesh drawn only at night. Pools: discs (3x3 vertex grid, so they follow the
// ground) under every lamp. Halos: a small camera-facing quad at each lamp head (aR > 0: the vertex shader spreads it
// in view space), so lamps read as lights from afar without bloom. spot = [x, z, pool radius, strength, head y, halo r].
function poolMesh(THREE, look, spots, heightAt) {
  const { U, FOG } = look, P = [], Q = [], I = [], R = [];
  const g = []; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) g.push([i, j]);
  for (const [x, z, r, k, hy, hr] of spots) {
    const y0 = heightAt(x, z);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const a = j * 3 + i; // CCW from above
      for (const v of [a, a + 3, a + 1, a + 1, a + 3, a + 4]) { const [u, w] = g[v], px = x + u * r, pz = z + w * r; P.push(px, heightAt(px, pz) + 0.07, pz); Q.push(u, w); I.push(k); R.push(0); }
    }
    for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { P.push(x, y0 + hy, z); Q.push(u, w); I.push(-1); R.push(hr); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('aP', new THREE.Float32BufferAttribute(Q, 2));
  geo.setAttribute('aI', new THREE.Float32BufferAttribute(I, 1));
  geo.setAttribute('aR', new THREE.Float32BufferAttribute(R, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uPool: { value: new THREE.Color(COLORS.pool) }, uLamp: { value: new THREE.Color(COLORS.lamp) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec2 aP; attribute float aI, aR; varying vec2 vP; varying float vI; varying vec3 vWorld;
      void main() {
        vP = aP; vI = aI; vWorld = position;
        vec4 mv = viewMatrix * vec4(position, 1.0); mv.xy += aP * aR;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`uniform vec3 uSunDir; ${FOG}
      uniform vec3 uPool, uLamp; uniform float uNight; varying vec2 vP; varying float vI; varying vec3 vWorld;
      void main() {
        float f = clamp(1.0 - dot(vP, vP), 0.0, 1.0);
        vec3 c = vI < 0.0 ? uLamp * f * f * f * 1.4 : uPool * f * f * vI; // halo: tight core; pool: soft
        c *= uNight;
        // fog(c) - fog(0) = c faded exactly as the ground under it (fog() mixes toward the horizon colour)
        gl_FragColor = vec4(max(fog(c, vWorld) - fog(vec3(0.0), vWorld), 0.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.layers.set(1); // not in the sun-shadow pass (its camera sees layer 0 only); the view camera enables layer 1
  return mesh;
}

// ---- build ----------------------------------------------------------------------------------------------------------

export function buildProps({ THREE, data, heightAt, preset, colliders = null }) {
  const group = new THREE.Group(), stats = { loaded: false, drawCalls: 0, triangles: 0 };
  group.name = 'props';
  const range = RANGE[preset] || RANGE.low, live = [];
  let pools = null, U = null, lastX = Infinity, lastZ = Infinity, layered = false;

  const url = `data/${encodeURIComponent(data.name || 'vit')}-props.json`;
  Promise.all([fetch(url).then(r => r.ok ? r.json() : null).catch(() => null), import('./look.js')]).then(([pd, look]) => {
    if (!pd) { console.info(`props: no ${url}`); return; }
    const M = models(THREE, look.paint), rows = pd.props, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const place = (x, z, yaw) => m4.compose(new THREE.Vector3(x, heightAt(x, z), z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(1, 1, 1));
    const signs = pd.signs || [];
    const { tex, L } = textAtlas(THREE, signs.map(s => s.name), preset);
    const material = propMaterial(THREE, look, tex);
    const tri = g => g.attributes.position.count / 3;

    // 3. the static street mesh
    const parts = [];
    for (const kind of ['bench', 'bin', 'rack', 'bollard']) {
      const r = rows[kind] || [];
      for (let i = 0; i < r.length; i += 3) parts.push(M[kind].clone().applyMatrix4(place(r[i], r[i + 1], r[i + 2])));
    }
    signs.forEach((s, i) => {
      const g = M.sign.clone(), [u0, v0, u1, v1] = L.uv(i), uv = g.attributes.uv.array, t = g.attributes.aText.array;
      for (let k = 0; k < t.length; k++) if (t[k]) { uv[k * 2] = u0 + uv[k * 2] * (u1 - u0); uv[k * 2 + 1] = v0 + uv[k * 2 + 1] * (v1 - v0); }
      parts.push(g.applyMatrix4(place(s.x, s.z, s.r)));
    });
    if (parts.length) { const street = new THREE.Mesh(concat(THREE, parts), material); street.name = 'street'; group.add(street); stats.triangles += tri(street.geometry); }
    if (colliders) for (const s of propSolids(rows, signs)) { const y = heightAt(s.x, s.z); colliders[s.t]({ ...s, y0: y - 1, y1: s.top ? y + s.top : Infinity }); }
    stats.solids = colliders ? propSolids(rows, signs).length : 0;

    // 1-2. lamps: instanced, nearest ones only
    const spots = [];
    for (const kind of ['lamp', 'garden']) {
      const r = rows[kind] || [], n = r.length / 3;
      if (!n) continue;
      const mesh = new THREE.InstancedMesh(M[kind], material, Math.min(n, range[kind][1]));
      mesh.frustumCulled = false; mesh.count = 0; mesh.name = kind; group.add(mesh);
      live.push({ kind, mesh, rows: r, r: range[kind][0], max: range[kind][1], tri: tri(M[kind]) });
      const [reach, rad, k, hy, hr] = kind === 'lamp' ? [1.45, 10, 0.7, 7.8, 1.1] : [0, 3.2, 0.45, 0.9, 0.35];
      for (let i = 0; i < r.length; i += 3) spots.push([r[i] + Math.sin(r[i + 2]) * reach, r[i + 1] + Math.cos(r[i + 2]) * reach, rad, k, hy, hr]);
    }
    if (spots.length) { pools = poolMesh(THREE, look, spots, heightAt); pools.name = 'pools'; group.add(pools); }
    U = look.U;
    lastX = Infinity;
    Object.assign(stats, { loaded: true, counts: pd.counts, signs: signs.length, atlas: [L.width, L.height],
      drawCalls: group.children.length, staticTriangles: stats.triangles, poolTriangles: pools ? tri(pools.geometry) : 0 });
  });

  function update(camera) {
    if (!layered) { camera.layers.enable(1); layered = true; }
    if (pools) pools.visible = U.uNight.value > 0.01;
    const { x, z } = camera.position;
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 < 15 * 15 || !live.length) return;
    lastX = x; lastZ = z;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    let shown = 0;
    for (const L of live) {
      const pick = nearest(L.rows, x, z, L.r, L.max);
      pick.forEach((idx, i) => { const r = L.rows, j = idx * 3;
        L.mesh.setMatrixAt(i, m4.compose(p.set(r[j], heightAt(r[j], r[j + 1]), r[j + 1]), q.setFromAxisAngle(up, r[j + 2]), one)); });
      L.mesh.count = pick.length; L.mesh.instanceMatrix.needsUpdate = true;
      stats[`${L.kind}Shown`] = pick.length; shown += pick.length * L.tri;
    }
    stats.triangles = stats.staticTriangles + shown + (pools?.visible ? stats.poolTriangles : 0);
  }
  return { group, update, stats };
}

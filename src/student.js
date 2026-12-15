// student.js: the player character, a low-poly VIT student. One SkinnedMesh with rigid skinning (every part follows
// exactly one bone), one shared material: 1 draw call. Hand-modelled stand-in until the Tripo character exists
// (MISSING: needs the Tripo key on openapi.tripo3d.ai).
//
// Proportions (metres): 1.74 tall, head 1/7.5 of that, hips at 0.95, thigh and shin 0.41 each, upper arm 0.28,
// forearm 0.25, shoulders at x +-0.19. Shapes are 8-sided cylinders, boxes and a few-sided sphere, flat-shaded.
// Face: two dark eye dots. Shirt, trousers, skin and hair vary by seed; the backpack carries the game's accent.
// Bones hang along local -Y and face -Z (the rig walks toward -Z); +X on a leg or arm swings it forward.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, LIGHT, FOG, palette } from './look.js';

const SKIN = ['#c68a5e', '#a96f47', '#8d5a3b', '#d9a27a', '#7a4b31', '#b97a50'];
const HAIR = ['#1a1615', '#241c18', '#2e221b', '#15120f'];
const SHIRT = ['#f1efe9', '#bcd3e8', '#8fa7c4', '#e6dac4', '#3d4a5c', '#c9d9c2'];
const PANTS = ['#2c3a55', '#3a3a40', '#4a5a72', '#5b4b3c'];

const NAMES = ['hips', 'torso', 'chest', 'neck', 'head', 'uArmL', 'fArmL', 'handL', 'uArmR', 'fArmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];

// the material: the world's two-tone light and fog, plus skinning and a soft feet-to-head value gradient
function studentMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexColors: true,
    vertexShader: /* glsl */`
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 objectNormal = normal;
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        vec3 transformed = position;
        #include <skinning_vertex>
        vCol = color * mix(0.9, 1.0, clamp(position.y / 1.74, 0.0, 1.0));
        vec4 wp = modelMatrix * vec4(transformed, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(modelMatrix) * objectNormal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 nn = normalize(vN);
        gl_FragColor = vec4(fog(twoTone(vCol, nn, shadowAt(vWorld + nn * 0.08)), vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

export function buildStudent(seed = 1) {
  const pick = (list, k) => list[Math.abs(Math.floor(seed * 7919 + k * 104729)) % list.length];
  const skin = pick(SKIN, 1), hair = pick(HAIR, 2), shirt = pick(SHIRT, 3), pants = pick(PANTS, 4);
  const shoe = '#f2f1ec', sole = '#cfcabf', pack = palette.accent, packDark = '#b8521d', eye = '#2a201c';

  // bones, in rest pose (model space: feet at y 0, facing -Z)
  const bones = {}, add = (name, parent, x, y, z) => {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z);
    (parent ? bones[parent] : null)?.add(b); bones[name] = b; return b;
  };
  add('hips', null, 0, 0.95, 0);
  add('torso', 'hips', 0, 0.1, 0); add('chest', 'torso', 0, 0.2, 0); add('neck', 'chest', 0, 0.2, 0); add('head', 'neck', 0, 0.06, 0);
  for (const [s, x] of [['L', -0.19], ['R', 0.19]]) {
    add('uArm' + s, 'chest', x, 0.17, 0); add('fArm' + s, 'uArm' + s, 0, -0.28, 0); add('hand' + s, 'fArm' + s, 0, -0.25, 0);
    add('thigh' + s, 'hips', x * 0.5, -0.02, 0); add('shin' + s, 'thigh' + s, 0, -0.41, 0); add('foot' + s, 'shin' + s, 0, -0.41, 0);
  }
  const list = NAMES.map(n => bones[n]);
  bones.hips.updateMatrixWorld(true);
  const at = n => new THREE.Vector3().setFromMatrixPosition(bones[n].matrixWorld);

  // parts: built at their rest place in model space, coloured, each bound to one bone
  const parts = [];
  function part(geo, hex, bone) {
    geo = geo.index ? geo.toNonIndexed() : geo;
    geo.deleteAttribute('uv'); geo.computeVertexNormals(); // flat facets
    const n = geo.attributes.position.count, c = new THREE.Color(hex), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const idx = NAMES.indexOf(bone);
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0).map((_, i) => i % 4 ? 0 : idx), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => i % 4 ? 0 : 1), 4));
    parts.push(geo);
  }
  const box = (w, h, d, p, hex, bone, rx = 0) => part(new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(p.x, p.y, p.z), hex, bone);
  const cyl = (r0, r1, h, p, hex, bone, seg = 8) => part(new THREE.CylinderGeometry(r1, r0, h, seg).translate(p.x, p.y, p.z), hex, bone);
  const v = (x, y, z) => new THREE.Vector3(x, y, z);

  const hips = at('hips'), chest = at('chest'), head = at('head');
  box(0.34, 0.2, 0.2, v(0, hips.y - 0.02, 0), pants, 'hips');                               // pelvis
  box(0.38, 0.32, 0.22, v(0, hips.y + 0.2, 0), shirt, 'torso');                             // belly, shirt tucked
  box(0.42, 0.26, 0.24, v(0, chest.y + 0.1, 0), shirt, 'chest');                            // chest and shoulders
  box(0.16, 0.035, 0.1, v(0, chest.y + 0.23, -0.07), shirt, 'chest');                       // collar
  cyl(0.055, 0.05, 0.08, v(0, chest.y + 0.25, 0), skin, 'neck');                            // neck
  part(new THREE.IcosahedronGeometry(0.115, 1).scale(0.92, 1.08, 1).translate(0, head.y + 0.11, 0), skin, 'head');
  part(new THREE.IcosahedronGeometry(0.12, 1).scale(0.95, 0.62, 1.02).translate(0, head.y + 0.17, 0.012), hair, 'head');
  for (const x of [-0.04, 0.04]) box(0.022, 0.026, 0.01, v(x, head.y + 0.12, -0.104), eye, 'head'); // two eye dots
  // backpack on the back (+Z) with straps over the shoulders
  box(0.32, 0.4, 0.15, v(0, chest.y - 0.02, 0.19), pack, 'chest');
  box(0.26, 0.14, 0.05, v(0, chest.y - 0.12, 0.28), packDark, 'chest');
  for (const x of [-0.12, 0.12]) box(0.045, 0.3, 0.03, v(x, chest.y + 0.06, -0.125), packDark, 'chest');
  for (const s of ['L', 'R']) {
    const sh = at('uArm' + s), el = at('fArm' + s), wr = at('hand' + s), th = at('thigh' + s), kn = at('shin' + s), an = at('foot' + s);
    cyl(0.062, 0.055, 0.17, v(sh.x, sh.y - 0.07, 0), shirt, 'uArm' + s);                    // sleeve
    cyl(0.048, 0.044, 0.13, v(sh.x, sh.y - 0.215, 0), skin, 'uArm' + s);                    // upper arm below the sleeve
    cyl(0.044, 0.036, 0.25, v(el.x, el.y - 0.125, 0), skin, 'fArm' + s);                    // forearm
    box(0.06, 0.09, 0.08, v(wr.x, wr.y - 0.045, 0), skin, 'hand' + s);                      // hand
    cyl(0.09, 0.075, 0.41, v(th.x, th.y - 0.205, 0), pants, 'thigh' + s);                   // thigh
    cyl(0.072, 0.06, 0.37, v(kn.x, kn.y - 0.185, 0), pants, 'shin' + s);                    // shin
    box(0.11, 0.08, 0.27, v(an.x, an.y - 0.06, -0.06), shoe, 'foot' + s);                   // chunky shoe
    box(0.115, 0.03, 0.28, v(an.x, an.y - 0.115, -0.06), sole, 'foot' + s);                 // sole
  }

  const geo = mergeGeometries(parts);
  const mesh = new THREE.SkinnedMesh(geo, studentMaterial());
  mesh.add(bones.hips);
  mesh.bind(new THREE.Skeleton(list));
  mesh.frustumCulled = false; // the bind-pose bounds do not follow the bones
  return { mesh, bones, rest: { hipsY: bones.hips.position.y } };
}

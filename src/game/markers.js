// markers.js: Campus Conquest in the world. Two instanced draw calls for every point together:
//   1. a ring on the ground (the capture zone, with the capture progress as an arc in the pushing school's colour)
//      and a soft beam of the owner's colour, one merged geometry; contested points pulse;
//   2. pressure bars: one billboarded bar per school with effort at a point (height = pressure), so you can read
//      where the rival schools' squads are and how hard they push.
// Unlit, flat colours: they read the same in the painted and realistic looks, day or night. Hidden when the mode
// is off. Fades out beyond ~1 km.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RING } from './capture.js';

const BEAM_H = 34, BAR_H = 4.5; // metres: beam height; bar height per 1.0 pressure (one player)

export function createMarkers(THREE, layout, heightAt, { low = false, teams }) {
  const n = layout.length, color = new Map(teams.map(t => [t.id, new THREE.Color(t.color)]));
  const neutral = new THREE.Color(0.93, 0.91, 0.86);
  const group = new THREE.Group(); group.name = 'game:markers'; group.visible = false;
  const uni = { uT: { value: 0 }, uCam: { value: new THREE.Vector3() } };

  // 1. rings + beams
  const tag = (g, part) => { g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count).fill(part), 1)); return g; };
  const ring = tag(new THREE.RingGeometry(RING - 0.8, RING, low ? 40 : 72, 1).rotateX(-Math.PI / 2).translate(0, 0.18, 0), 0);
  const beam = tag(new THREE.CylinderGeometry(1.1, 1.1, BEAM_H, low ? 10 : 18, 1, true).translate(0, BEAM_H / 2, 0), 1);
  const geo = mergeGeometries([ring, beam]);
  const iOwn = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3), iCap = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const iInfo = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); // prog, contested, you are here, neutral
  geo.setAttribute('iOwn', iOwn); geo.setAttribute('iCap', iCap); geo.setAttribute('iInfo', iInfo);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: uni,
    vertexShader: /* glsl */`
      attribute float aPart; attribute vec3 iOwn; attribute vec3 iCap; attribute vec4 iInfo;
      uniform vec3 uCam;
      varying float vPart, vFade, vH; varying vec3 vOwn, vCap; varying vec4 vInfo; varying vec2 vXZ;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vPart = aPart; vOwn = iOwn; vCap = iCap; vInfo = iInfo; vXZ = position.xz; vH = position.y / ${BEAM_H.toFixed(1)};
        vFade = 1.0 - smoothstep(800.0, 1300.0, distance(wp.xz, uCam.xz));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uT;
      varying float vPart, vFade, vH; varying vec3 vOwn, vCap; varying vec4 vInfo; varying vec2 vXZ;
      void main() {
        float pulse = vInfo.y > 0.5 ? 0.6 + 0.4 * sin(uT * 7.0) : 1.0;
        vec3 c; float a;
        if (vPart < 0.5) { // ring: owner colour, the progress arc clockwise from north in the pushing school's colour
          float ang = atan(vXZ.x, -vXZ.y) / 6.28318 + 0.5;
          bool arc = ang < vInfo.x;
          c = arc ? vCap * 1.15 : vOwn; a = arc ? 0.95 : mix(0.8, 0.55, vInfo.w);
          a *= arc ? 1.0 : pulse; c = mix(c, vec3(1.0), vInfo.z * 0.25);
        } else { // beam: fades upward; the pushing school's colour rises with the progress
          c = vH < vInfo.x ? vCap : vOwn;
          a = (1.0 - vH) * (1.0 - vH) * mix(0.5, 0.22, vInfo.w) * pulse;
        }
        gl_FragColor = vec4(c, a * vFade);
      }`,
  });
  const rings = new THREE.InstancedMesh(geo, mat, n); rings.frustumCulled = false; rings.name = 'game:rings'; rings.layers.set(1); // layer 1: the view camera only, not the sun-shadow pass
  const m4 = new THREE.Matrix4();
  layout.forEach((p, j) => { m4.makeTranslation(p.x, heightAt(p.x, p.z), p.z); rings.setMatrixAt(j, m4); });
  group.add(rings);

  // 2. pressure bars (billboards)
  const maxBars = n * teams.length;
  const bgeo = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0));
  const bBase = new THREE.InstancedBufferAttribute(new Float32Array(maxBars * 3), 3), bBar = new THREE.InstancedBufferAttribute(new Float32Array(maxBars * 2), 2);
  const bCol = new THREE.InstancedBufferAttribute(new Float32Array(maxBars * 3), 3);
  bgeo.setAttribute('bBase', bBase); bgeo.setAttribute('bBar', bBar); bgeo.setAttribute('bCol', bCol); bgeo.instanceCount = 0;
  const bmat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: uni,
    vertexShader: /* glsl */`
      attribute vec3 bBase; attribute vec2 bBar; attribute vec3 bCol; uniform vec3 uCam;
      varying vec3 vCol; varying float vFade, vY;
      void main() {
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 wp = bBase + right * (bBar.x + position.x * 0.95) + vec3(0.0, position.y * bBar.y, 0.0);
        vCol = bCol; vY = position.y; float d = distance(wp.xz, uCam.xz); vFade = (1.0 - smoothstep(380.0, 520.0, d)) * mix(0.25, 1.0, smoothstep(8.0, 22.0, d)); // faint up close: the card has the numbers
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol; varying float vFade, vY;
      void main() { gl_FragColor = vec4(vCol * mix(0.7, 1.1, vY), 0.92 * vFade); }`,
  });
  const bars = new THREE.Mesh(bgeo, bmat); bars.frustumCulled = false; bars.name = 'game:bars'; bars.layers.set(1);
  group.add(bars);

  const order = teams.map(t => t.id);
  function update(view, camera, dt) {
    uni.uT.value += dt; uni.uCam.value.copy(camera.position);
    let k = 0;
    view.forEach((p, j) => {
      const own = color.get(p.owner) || neutral, cap = color.get(p.cap) || own;
      iOwn.setXYZ(j, own.r, own.g, own.b); iCap.setXYZ(j, cap.r, cap.g, cap.b);
      iInfo.setXYZW(j, p.cap ? p.prog : 0, p.contested ? 1 : 0, p.here ? 1 : 0, p.owner ? 0 : 1);
      const on = order.filter(id => p.press[id] > 0), y = heightAt(p.x, p.z) + 2.2;
      on.forEach((id, s) => {
        const c = color.get(id);
        bBase.setXYZ(k, p.x, y, p.z); bBar.setXY(k, (s - (on.length - 1) / 2) * 1.15, Math.max(0.4, p.press[id] * BAR_H)); bCol.setXYZ(k, c.r, c.g, c.b); k++;
      });
    });
    iOwn.needsUpdate = iCap.needsUpdate = iInfo.needsUpdate = true;
    bBase.needsUpdate = bBar.needsUpdate = bCol.needsUpdate = true; bgeo.instanceCount = k;
    bars.visible = k > 0;
  }
  const stats = { calls: 2, rings: n, bars: () => bgeo.instanceCount };
  return { group, update, stats };
}

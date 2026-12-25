// shadows.js: sun shadows. One orthographic depth map of the area the camera looks at, re-laid every frame on
// presets that have it (quality.js shadowMap; Low has none). The box is snapped to whole texels in the light's frame
// (quality.js shadowFrame) so edges never crawl; materials read it through shadowAt() in look.js LIGHT.
import * as THREE from 'three';
import { U } from './look.js';
import { shadowFrame } from './quality.js';

export function createShadows(renderer, scene, mapSize, { size = 180, hide = [] } = {}) {
  if (!mapSize) return { update() {}, setEnabled() {}, stats: { mapSize: 0 } };
  const depth = new THREE.DepthTexture(mapSize, mapSize);
  const target = new THREE.WebGLRenderTarget(mapSize, mapSize, { depthTexture: depth, depthBuffer: true });
  const far = 1400, cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 1, far);
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
  U.uShadowMap.value = depth; U.uShadowOn.value = 1; U.uShadowTexel.value = 1 / mapSize;
  U.uShadowBias.value = (size / mapSize) * 1.5 / far; // about 1.5 texels of depth
  const look = new THREE.Vector3(), mid = new THREE.Vector3();

  // camera: the view camera. The box sits a third of its size ahead of it, on the ground plane, where the eye looks.
  let enabled = true;
  function setEnabled(on) { enabled = !!on; U.uShadowOn.value = enabled ? 1 : 0; stats.on = enabled; }
  function update(camera) {
    if (!enabled) return;
    camera.getWorldDirection(look); look.y = 0;
    if (look.lengthSq() < 1e-6) look.set(0, 0, -1);
    mid.copy(camera.position).addScaledVector(look.normalize(), size * 0.33);
    const sun = U.uSunDir.value, f = shadowFrame([sun.x, sun.y, sun.z], [mid.x, camera.position.y - 20, mid.z], size, mapSize);
    const c = new THREE.Vector3(...f.center);
    cam.position.copy(c).addScaledVector(new THREE.Vector3(...f.forward), -far * 0.5);
    cam.up.set(...f.up); cam.lookAt(c); cam.updateMatrixWorld();
    U.uShadowMat.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const was = hide.map(o => o.visible); hide.forEach(o => { o.visible = false; });
    const prevTarget = renderer.getRenderTarget(); scene.overrideMaterial = depthOnly;
    renderer.setRenderTarget(target); renderer.clear(); renderer.render(scene, cam);
    renderer.setRenderTarget(prevTarget); scene.overrideMaterial = null;
    hide.forEach((o, i) => { o.visible = was[i]; });
  }
  const stats = { mapSize, size, on: true };
  return { update, setEnabled, stats };
}

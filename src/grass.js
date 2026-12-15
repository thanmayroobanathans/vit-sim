// grass.js: owned by the grass agent (look pass, wave 1). Contract with main.js, which must not change:
//   buildGrass({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
// group is added to the scene once; update runs every frame after the player moves. Start: empty.
import * as THREE from 'three';

export function buildGrass() {
  return { group: new THREE.Group(), update() {}, stats: {} };
}

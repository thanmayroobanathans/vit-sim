// water.js: owned by the water agent (look pass, wave 1). Contract with main.js, which must not change:
//   buildWater({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
// group is added to the scene once; update runs every frame after the player moves. Start: empty.
import * as THREE from 'three';

export function buildWater() {
  return { group: new THREE.Group(), update() {}, stats: {} };
}

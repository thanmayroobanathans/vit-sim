// props.js: owned by the props agent (look pass, wave 1). Contract with main.js, which must not change:
//   buildProps({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
// group is added to the scene once; update runs every frame after the player moves. Start: empty.
import * as THREE from 'three';

export function buildProps() {
  return { group: new THREE.Group(), update() {}, stats: {} };
}

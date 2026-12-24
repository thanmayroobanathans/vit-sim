// textures.js: the surface detail maps, loaded after the world is up (the game never waits for them).
//
// Six Poly Haven CC0 scans packed by tools/pack_textures.py into five WebP files, luminance only (the hue stays the
// painted map's, so satellite-matched colours are kept): ground_detail RGBA = grass, laterite soil, asphalt, paving;
// ground_normal_a/b = their normals two per file; wall_detail R plaster, G roof concrete; wall_normal plaster + roof.
// Detail channels have mean 0.5, so x2 keeps a surface's average colour. Low loads the 512 px albedo detail only;
// High adds normals; Ultra takes 1024 px albedo detail and 16x anisotropy.
import * as THREE from 'three';
import { U } from './look.js';

const SLOTS = ['uGroundDet', 'uGroundNrmA', 'uGroundNrmB', 'uWallDet', 'uWallNrm'];

export function loadDetail(renderer, preset, base = 'data/tex') {
  const size = preset === 'ultra' ? 1024 : 512, normals = preset !== 'low';
  const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), { low: 2, high: 8, ultra: 16 }[preset] || 4);
  const files = { uGroundDet: `${size}/ground_detail`, uWallDet: `${size}/wall_detail` };
  if (normals) Object.assign(files, { uGroundNrmA: '512/ground_normal_a', uGroundNrmB: '512/ground_normal_b', uWallNrm: '512/wall_normal' });
  const loader = new THREE.TextureLoader();
  const jobs = Object.entries(files).map(([k, f]) => loader.loadAsync(`${base}/${f}.webp`).then(t => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = aniso;
    return [k, t];
  }));
  const stats = { size, normals, loaded: 0 };
  const done = Promise.all(jobs).then(list => {
    for (const [k, t] of list) U[k].value = t;
    U.uDetailOn.value = normals ? 2 : 1; stats.loaded = list.length;
  }).catch(e => { console.warn('detail textures unavailable', e); });
  return { done, stats, slots: SLOTS };
}

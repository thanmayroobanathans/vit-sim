// landmarks/index.js: the registry of hand-built landmarks. One builder file per landmark, keyed here by the id of
// the map building it replaces (OSM "w<way id>" / "r<relation id>", or "s<n>" in the offline sample). The extruded
// building with that id is skipped (buildings.js), its footprint still blocks the player, and the builder's merged
// mesh stands in its place. See README.md in this folder for the workflow and the budget.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { palette, paint, solidMaterial } from '../look.js';
import exampleTower from './example.js';
import sjt from './sjt.js';
import tt from './tt.js';
import mb from './mb.js';
import smv from './smv.js';
import gdn from './gdn.js';
import prp from './prp.js';
import mgb from './mgb.js';
import anna from './anna.js';

export const LANDMARKS = {
  s4: exampleTower, // "Tower" in data/sample.json. Add yours: w123456789: myLibrary,
  r20995799: sjt, // SJT · Silver Jubilee Tower
  r21134208: tt, // TT · Technology Tower
  r14938176: mb, // MB · Main Building
  r20827200: smv, // SMV · Sir M. Visvesvaraya Block
  r20994538: gdn, // GDN · G.D. Naidu Block
  w1542862452: prp, // PRP · Pearl Research Park
  w741165347: mgb, // MGB · Mahatma Gandhi Block
  w1548342976: anna, // Anna Auditorium
};

export function buildLandmarks(records, heightAt) {
  const material = solidMaterial(), group = new THREE.Group(), built = [];
  for (const rec of records) {
    const build = LANDMARKS[rec.id];
    if (!build) continue;
    try {
      const obj = build({ THREE, building: rec, heightAt, palette, paint, mergeGeometries, material });
      obj.name = `landmark:${rec.id}`;
      group.add(obj);
      built.push(rec.id);
    } catch (e) { console.warn(`landmark ${rec.id} failed to build:`, e); } // a silent failure is easy to miss: check toolkit.info.landmarks
  }
  let triangles = 0, drawCalls = 0;
  group.traverse(o => { if (o.isMesh) { drawCalls++; const g = o.geometry; triangles += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  return { group, stats: { landmarks: built, drawCalls, triangles } };
}

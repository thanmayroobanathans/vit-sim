// landmarks/index.js: the registry of hand-built landmarks. One builder file per landmark, keyed here by the id of
// the map building it replaces (OSM "w<way id>" / "r<relation id>", or "s<n>" in the offline sample). The extruded
// building with that id is skipped (buildings.js), its footprint still blocks the player, and the builder's merged
// mesh stands in its place. See README.md in this folder for the workflow and the budget.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { palette, paint, solidMaterial } from '../look.js';
import exampleTower from './example.js';
import sjt, { porch as sjtPorch } from './sjt.js';
import tt from './tt.js';
import mb from './mb.js';
import smv from './smv.js';
import gdn from './gdn.js';
import prp from './prp.js';
import mgb from './mgb.js';
import anna from './anna.js';
import library from './library.js';
import maingate from './maingate.js';
import hostel from './hostel.js';

export const LANDMARKS = {
  s4: exampleTower, // "Tower" in data/sample.json. Add yours: w123456789: myLibrary,
  r20995799: sjt, // SJT · Silver Jubilee Tower
  ms648: sjtPorch, // SJT's porte-cochère (a Microsoft footprint in front of the NW face; an open canopy, not a room)
  r21134208: tt, // TT · Technology Tower
  r14938176: mb, // MB · Main Building
  r20827200: smv, // SMV · Sir M. Visvesvaraya Block
  r20994538: gdn, // GDN · G.D. Naidu Block
  w1542862452: prp, // PRP · Pearl Research Park
  w741165347: mgb, // MGB · Mahatma Gandhi Block
  w1548342976: anna, // Anna Auditorium
  w93175156: library, // Periyar EVR Central Library
  w1555145366: maingate, // Main Gate: monolith, pylons, gates, booth and the gatehouse (OSM "Main Gate UNI Entrance")
  // hostels (one parametric builder, per-block settings in hostel.js HOSTELS): men's MH A-J, K-T; ladies' LH
  r21239227: hostel, w1117413508: hostel, w741164860: hostel, r21239226: hostel, r21358623: hostel, // MH A, B, B Annex, C, D
  w556539018: hostel, r21358622: hostel, w556539007: hostel, r21358621: hostel, w556538998: hostel, // MH D Annex, E, F, G, H
  w556538997: hostel, w556539010: hostel, w1117413509: hostel, // MH J, two unnamed OSM dormitories in the MH west cluster
  r21136438: hostel, r21136436: hostel, r21109571: hostel, w1540238549: hostel, r21109570: hostel, // MH K, L, M, M Annex, N
  w1539926098: hostel, r21111598: hostel, r21116787: hostel, w1432256652: hostel, w1432256651: hostel, // MH P, Q, R, S, T
  r20992887: hostel, w370766286: hostel, w1095528323: hostel, w1095528324: hostel, w1557664366: hostel, // LH A, B, G, H, J
  r21161420: hostel, r21161419: hostel, r21145439: hostel, r21145440: hostel, r21145438: hostel, // LH Mother Teresa, Jhansi Rani, Ida Scudder, Suu Kyi, unnamed
};

export function buildLandmarks(records, heightAt, colliders = null) { // colliders.js: builders register pillars, booths...
  const material = solidMaterial(), group = new THREE.Group(), built = [];
  for (const rec of records) {
    const build = LANDMARKS[rec.id];
    if (!build) continue;
    try {
      const obj = build({ THREE, building: rec, heightAt, palette, paint, mergeGeometries, material, colliders });
      obj.name = `landmark:${rec.id}`;
      group.add(obj);
      built.push(rec.id);
    } catch (e) { console.warn(`landmark ${rec.id} failed to build:`, e); } // a silent failure is easy to miss: check toolkit.info.landmarks
  }
  let triangles = 0, drawCalls = 0;
  group.traverse(o => { if (o.isMesh) { drawCalls++; const g = o.geometry; triangles += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  return { group, stats: { landmarks: built, drawCalls, triangles } };
}

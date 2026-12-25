// net/remote.js: friends in the world. Each remote player is the same customisable student as yours
// (character.js) with its own bike (bike.js), posed from net/interp.js samples, plus a name tag: a positioned HTML
// label (crisp text in any script, no render-pass cost), in their school's colour once they play Campus Conquest.
//
//   const R = createRemotes({ THREE, scene, el, teams })
//   R.add(id) / R.setLook(id, look) / R.setInfo(id, { name, team }) / R.emote(id, text) / R.remove(id)
//   R.update(dt, camera, poseOf)   poseOf(id) -> a pose sample or null; returns nothing
//   R.stats                        { players, animated, labels }
//
// Cost per player: the student (one skinned draw call, also drawn into the shadow map) and, when riding, the bike
// (4 meshes). Far players are simplified: beyond ANIM_NEAR their animation steps at a quarter of the frame rate,
// beyond HIDE they are not drawn at all; tags show within TAG_FAR.
import { buildCharacter, leanAngle } from '../character.js';
import { buildBike } from '../bike.js';

export const TAG_FAR = 60, ANIM_NEAR = 40, HIDE = 260;

export function createRemotes({ THREE, scene, el, teams = [] }) {
  const list = new Map(), color = id => teams.find(t => t.id === id)?.color || null;
  const stats = { players: 0, animated: 0, labels: 0 };
  const v = new THREE.Vector3();

  function add(id) {
    if (list.has(id)) return list.get(id);
    const character = buildCharacter(), bike = buildBike(), rig = new THREE.Group();
    rig.name = `friend:${id}`; rig.add(character.object, bike.group); rig.visible = false;
    scene.add(rig);
    const tag = document.createElement('div'); tag.className = 'net-tag'; tag.hidden = true;
    const dot = document.createElement('i'), name = document.createElement('span'), say = document.createElement('em');
    tag.append(dot, name, say); el.append(tag);
    const r = { id, rig, character, bike, tag, dot, name, say, last: null, acc: 0, frame: 0, sayT: 0, lean: 0 };
    list.set(id, r); stats.players = list.size; return r;
  }
  function setLook(id, look) { const r = list.get(id) || add(id); if (look) r.character.setLook(look); }
  function setInfo(id, { name, team }) {
    const r = list.get(id) || add(id);
    if (name !== undefined) r.name.textContent = name; // textContent: a name is never markup
    const c = team !== undefined ? color(team) : undefined;
    if (c !== undefined) { r.dot.hidden = !c; if (c) r.dot.style.background = c; r.tag.style.borderColor = c || ''; }
  }
  function emote(id, text) { const r = list.get(id); if (!r) return; r.say.textContent = text; r.sayT = 3; }
  function remove(id) {
    const r = list.get(id); if (!r) return;
    r.character.dispose(); r.rig.removeFromParent();
    r.rig.traverse(o => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
    r.tag.remove(); list.delete(id); stats.players = list.size;
  }

  function update(dt, camera, poseOf) {
    let animated = 0, labels = 0;
    const w = innerWidth || 1, h = innerHeight || 1;
    for (const r of list.values()) {
      const p = poseOf(r.id);
      if (!p) { r.rig.visible = false; r.tag.hidden = true; continue; }
      const d = Math.hypot(p.x - camera.position.x, p.z - camera.position.z);
      const moved = r.last ? Math.hypot(p.x - r.last.x, p.z - r.last.z) : 0;
      r.last = { x: p.x, z: p.z };
      r.rig.visible = d < HIDE;
      if (r.rig.visible) {
        r.rig.position.set(p.x, p.y, p.z); r.rig.rotation.y = p.yaw;
        r.lean += ((p.riding ? leanAngle(p.speed, p.turn) : 0) - r.lean) * Math.min(1, dt * 5);
        r.rig.rotation.z = r.lean; r.bike.group.visible = p.riding;
        const ground = p.onGround && moved < 5 ? moved : 0; // a teleport is not a stride
        r.acc += dt; r.dist = (r.dist || 0) + ground; r.frame++;
        if (d < ANIM_NEAR || r.frame % 4 === 0) {
          if (p.riding) r.bike.update(r.dist, p.crank);
          r.character.update(r.acc, { speed: Math.max(0, p.speed), dist: r.dist, onGround: p.onGround, riding: p.riding, vy: p.vy, crank: p.crank, turn: p.riding ? 0 : Math.max(-0.8, Math.min(0.8, p.turn * 0.5)) });
          r.acc = 0; r.dist = 0; animated++;
        }
      }
      if (r.sayT > 0 && (r.sayT -= dt) <= 0) r.say.textContent = '';
      // the tag: over the head, only when near and in front of the camera
      v.set(p.x, p.y + (p.riding ? 2.35 : 2.15), p.z).project(camera);
      const show = d < TAG_FAR && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      r.tag.hidden = !show;
      if (show) { r.tag.style.transform = `translate(${((v.x + 1) / 2 * w).toFixed(1)}px, ${((1 - v.y) / 2 * h).toFixed(1)}px) translate(-50%, -100%)`; labels++; }
    }
    stats.animated = animated; stats.labels = labels;
  }

  return { add, setLook, setInfo, emote, remove, update, stats, has: id => list.has(id), get size() { return list.size; },
    clear() { for (const id of [...list.keys()]) remove(id); } };
}

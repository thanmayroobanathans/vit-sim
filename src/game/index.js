// game/index.js: the optional game layer, wired into the world. Discover VIT (find real spots by walking near them,
// achievements) and Campus Conquest (schools capture landmarks; rival schools learn by game theory). Nothing here
// ever blocks free roaming: no timers that end anything, no locked areas, no forced objectives; G opens the panel.
//
//   const game = createGame({ THREE, scene, camera, places, player, heightAt, freeSpot, preset })
//   game.update(dt, hour)   every frame while playing     game.toggle() / game.show(on) / game.isOpen()
//   game.stats              counts for toolkit.info       game.simulate(seconds)  debug fast-forward of the season
// State: conquest.js (getState / applyRemote / onChange), saved in localStorage 'btb.game'.
import * as C from './conquest.js';
import { SPOTS, POINTS, TEAMS, GROUPS, ACHIEVEMENTS, resolveSpots } from './spots.js';
import { checkDiscovery, checkAchievements, hint } from './discovery.js';
import { RING } from './capture.js';
import { createMarkers } from './markers.js';
import { createBursts } from './vfx.js';
import { TEAMS as TEAM_LIST } from './spots.js';
import { chime, fanfare } from '../sfx.js';

const KEY = 'btb.game';
const SHORT = { library: 'Library', foodcourt: 'Food Court', anna: 'Anna Audi', gate: 'Main Gate', stadium: 'Stadium' };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const team = id => TEAMS.find(t => t.id === id);
const dot = id => `<i class="g-dot" style="background:${team(id)?.color || '#ddd'}"></i>`;
const kfmt = v => v >= 10000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v));

export function createGame({ THREE, scene, camera, places, player, heightAt, freeSpot, preset }) {
  const $ = id => document.getElementById(id);
  const spots = resolveSpots(SPOTS, places.list);
  const layout = resolveSpots(POINTS, places.list).map(p => {
    const [x, z] = freeSpot(p.x, p.z, true); // the ring stands on open ground in front of the building
    return { id: p.id, name: SHORT[p.id] || p.name.split(' · ')[0], x, z, v: p.v };
  });
  C.init(layout);
  try { const s = localStorage.getItem(KEY); if (s) C.load(JSON.parse(s)); } catch { /* corrupt or private mode: a fresh game */ }
  let dirty = false, saveT = 0;
  const save = () => { dirty = false; try { localStorage.setItem(KEY, JSON.stringify(C.getState())); } catch { /* full or private */ } };
  C.onChange(r => { dirty = true; if (r !== 'tick') save(); });
  addEventListener('pagehide', () => dirty && save());

  const markers = createMarkers(THREE, layout, heightAt, { low: preset === 'low', teams: TEAMS });
  scene.add(markers.group); camera.layers.enable(1);
  const bursts = createBursts(THREE, scene, heightAt, { low: preset === 'low' });
  const teamColor = id => (TEAM_LIST.find(t => t.id === id) || {}).color || '#ffffff';

  // ---- toasts: discoveries, achievements, captures (queued, one at a time)
  const queue = []; let toastT = 0;
  function toast(kind, name, fact = '', cls = '') { queue.push({ kind, name, fact, cls }); if (queue.length > 6) queue.shift(); }
  function toastTick(dt) {
    const el = $('g-toast'); if (!el) return;
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) el.classList.remove('on'); return; }
    if (!queue.length) return;
    const q = queue.shift();
    el.querySelector('.g-kind').textContent = q.kind; el.querySelector('.g-name').textContent = q.name;
    el.querySelector('.g-fact').textContent = q.fact; el.querySelector('.g-fact').hidden = !q.fact;
    el.className = `on ${q.cls}`; toastT = q.fact ? 5.5 : 3.5;
  }
  const foundCount = () => spots.filter(s => C.discovery().found[s.id]).length;
  function onDiscovery(ev) {
    for (const e of ev) {
      if (e.type === 'spot') { chime(); bursts.burst(player.pos.x, player.pos.z, '#ffc24a', 'discover'); toast(`Discovered · ${foundCount()} / ${spots.length}`, e.spot.name, e.spot.fact); }
      else { fanfare(); toast('Achievement', e.ach.name, e.ach.desc, 'ach'); }
    }
    if (ev.length) { C.touch('discovery'); if (open && tab === 'discover') render(true); }
  }

  // ---- panel
  let open = false, tab = 'discover', renderT = 0, confirmReset = false;
  const panel = $('game'), body = $('g-body');
  function show(on = !open) {
    open = on; panel.hidden = !on; $('btn-game')?.setAttribute('aria-pressed', String(on));
    if (on) { if (document.pointerLockElement) document.exitPointerLock(); render(true); }
  }
  function setTab(t) { tab = t; for (const b of panel.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === t)); render(true); }
  panel.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) setTab(b.dataset.tab);
    else if (b.dataset.team) { C.setTeam(b.dataset.team); C.setEnabled(true); render(true); }
    else if (b.dataset.on) { C.setEnabled(b.dataset.on === '1'); render(true); }
    else if (b.id === 'g-reset') { if (confirmReset) { C.reset(); confirmReset = false; } else confirmReset = true; render(true); }
    else if (b.id === 'game-close') show(false);
  });
  $('btn-game')?.addEventListener('click', () => show());
  $('g-chip')?.addEventListener('click', () => { show(true); setTab('conquest'); });

  function discoverHTML() {
    const D = C.discovery(), n = foundCount(), pos = player.pos;
    let h = `<div class="g-prog"><b>${n}</b> of ${spots.length} spots found<div class="g-barbg"><div style="width:${(100 * n / spots.length).toFixed(1)}%"></div></div></div>
      <p class="note">Walk or ride near a real VIT spot to find it. Nothing is timed and nothing is locked.</p>
      <h3>Achievements</h3><ul class="g-ach">${ACHIEVEMENTS.map(a => `<li class="${D.ach[a.id] ? 'got' : ''}"><b>${D.ach[a.id] ? '✓ ' : ''}${esc(a.name)}</b><span>${esc(a.desc)}</span></li>`).join('')}</ul>`;
    for (const [g, label] of Object.entries(GROUPS)) {
      const list = spots.filter(s => s.group === g); if (!list.length) continue;
      list.sort((a, b) => (!!D.found[b.id] - !!D.found[a.id]) || (Math.hypot(a.x - pos.x, a.z - pos.z) - Math.hypot(b.x - pos.x, b.z - pos.z)));
      h += `<h3>${label} <span class="note">${list.filter(s => D.found[s.id]).length} / ${list.length}</span></h3><ul class="g-spots">` + list.map(s => D.found[s.id]
        ? `<li><b>${esc(s.name)}</b>${s.fact ? `<span>${esc(s.fact)}</span>` : ''}</li>`
        : `<li class="lock"><b>Undiscovered</b><span>${hint(s, pos)}</span></li>`).join('') + '</ul>';
    }
    const fr = Object.values(C.getState().friends || {});
    if (fr.length) h += `<h3>Friends</h3><ul class="g-spots">${fr.map(f => `<li>${f.team ? dot(f.team) + f.team : 'A friend'} · ${f.found} found</li>`).join('')}</ul>`;
    return h;
  }
  function conquestHead() {
    const my = C.team(), on = C.isOn();
    return `<p class="note">Take landmarks for your school: stand in a ring to push, and every point you hold earns influence each second.
      Rival schools are AI players. Every 15 s each sends 4 squads across the points like a Colonel Blotto game, learning from what
      everyone did (multiplicative weights or fictitious play), so they crowd valuable points and leave crowded ones. The bars over a ring
      show their squads. No time limit: the season waits whenever you leave.</p>
      <fieldset><legend>Your school</legend><div class="g-seg g-teams">${TEAMS.map(t => `<button data-team="${t.id}" aria-pressed="${t.id === my}" title="${esc(t.name)}">${dot(t.id)}${t.id}</button>`).join('')}</div></fieldset>
      <fieldset><legend>Campus Conquest</legend><div class="g-seg"><button data-on="1" aria-pressed="${on}" ${my ? '' : 'disabled'}>On</button><button data-on="0" aria-pressed="${!on}">Off</button>
      <button id="g-reset">${confirmReset ? 'Sure? Tap again' : 'New season'}</button></div>${my ? '' : '<p class="note">Pick your school to start.</p>'}</fieldset>
      <div id="g-live"></div>`;
  }
  function conquestLive() {
    const st = C.standings(), view = C.view(), names = layout.map(p => p.name), s = C.getState();
    const focus = r => { if (r.rule !== 'mwu' && r.rule !== 'fp') return ''; const j = r.plan.indexOf(Math.max(...r.plan)); return `${esc(names[j])} ${Math.round(r.plan[j] * 100)}%`; };
    let h = `<h3>Season ${s.season} standings</h3><table class="g-table"><tr><th>#</th><th>School</th><th>Influence</th><th>Held</th><th>Plays by</th><th>Focus</th></tr>` +
      st.map((r, i) => `<tr class="${r.rule === 'you' ? 'me' : ''}"><td>${i + 1}</td><td>${dot(r.id)}${r.id}</td><td>${kfmt(r.inf)}</td><td>${r.held}</td><td>${r.rule === 'you' ? 'You' : r.rule === 'friends' ? 'Friends' : r.rule.toUpperCase()}</td><td>${focus(r)}</td></tr>`).join('') + '</table>';
    h += '<h3>Points</h3><ul class="g-points">' + view.map(p => {
      const pr = Object.entries(p.press).sort((a, b) => b[1] - a[1]), tot = Math.max(2, pr.reduce((a, [, v]) => a + v, 0));
      return `<li><div class="g-prow"><b>${esc(p.name)}</b><span class="g-val">${'★'.repeat(p.v)}</span><span>${p.owner ? dot(p.owner) + p.owner : 'Neutral'}</span>${p.contested ? '<span class="g-hot">contested</span>' : ''}</div>
        <div class="g-press">${pr.map(([id, v]) => `<i style="width:${(100 * v / tot).toFixed(1)}%;background:${team(id).color}" title="${id} ${v}"></i>`).join('')}</div>
        ${p.cap && p.prog > 0 ? `<div class="g-capbar"><i style="width:${(p.prog * 100).toFixed(0)}%;background:${team(p.cap).color}"></i></div>` : ''}</li>`;
    }).join('') + '</ul>';
    return h;
  }
  function render(full = false) {
    if (!open) return;
    if (tab === 'discover') { const y = body.scrollTop; body.innerHTML = discoverHTML(); body.scrollTop = y; return; }
    if (full || !$('g-live')) { const y = body.scrollTop; body.innerHTML = conquestHead(); body.scrollTop = y; }
    $('g-live').innerHTML = conquestLive();
  }

  // ---- HUD: the nearest point's card, and your school's place in the standings
  function hud(view) {
    const card = $('g-point'), chip = $('g-chip');
    if (!C.isOn()) { if (card) card.hidden = true; if (chip) chip.hidden = true; return; }
    const st = C.standings(), i = st.findIndex(r => r.id === C.team());
    if (chip) { chip.hidden = false; chip.innerHTML = `${dot(C.team())}<span>${C.team()}</span> #${i + 1}<span class="g-inf"> · ${kfmt(st[i].inf)}</span>`; }
    let near = null, nd = 45;
    for (const p of view) { const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z); if (d < nd) { nd = d; near = p; } }
    if (!card) return;
    card.hidden = !near; if (!near) return;
    const pr = Object.entries(near.press).sort((a, b) => b[1] - a[1]).slice(0, 5), mine = near.owner === C.team();
    const status = near.contested ? 'Contested: the lead school pushes at the speed of its lead' : near.here ? (mine && !near.cap ? 'Holding it for your school' : 'You are pushing for your school') : nd > RING ? 'Step into the ring to push' : '';
    card.innerHTML = `<div class="g-prow"><b>${esc(near.name)}</b><span class="g-val">${'★'.repeat(near.v)}</span><span>${near.owner ? `${dot(near.owner)}Held by ${near.owner}` : 'Neutral'}</span></div>
      ${near.cap && near.prog > 0 ? `<div class="g-capbar"><i style="width:${(near.prog * 100).toFixed(0)}%;background:${team(near.cap).color}"></i></div><div class="note">${near.cap} taking it: ${Math.round(near.prog * 100)}%</div>` : ''}
      <div class="g-rows">${pr.map(([id, v]) => `<div>${dot(id)}<span>${id}</span><i style="width:${Math.min(100, v * 60)}px;background:${team(id).color}"></i><em>${v.toFixed(1)}</em></div>`).join('') || '<div class="note">No squads here right now</div>'}</div>
      ${status ? `<div class="note">${status}</div>` : ''}`;
  }

  // ---- per frame
  let checkT = 0, hudT = 0, lastX = player.pos.x, lastZ = player.pos.z, lastHour = 12;
  let others = () => []; // friends in the room ([{ team, x, z }], from src/net via setOthers) push in rings too
  function update(dt, hour = 12) {
    lastHour = hour;
    checkT -= dt;
    if (checkT <= 0) {
      checkT = 0.25;
      const moved = Math.hypot(player.pos.x - lastX, player.pos.z - lastZ); lastX = player.pos.x; lastZ = player.pos.z;
      onDiscovery(checkDiscovery(C.discovery(), spots, player.pos, { hour, bike: !!player.state.bike, moved }));
    }
    if (C.isOn()) {
      for (const e of C.tick(dt, { humans: [{ team: C.team(), x: player.pos.x, z: player.pos.z }, ...others()] })) {
        if (e.point && Math.hypot(e.point.x - camera.position.x, e.point.z - camera.position.z) < 450) bursts.burst(e.point.x, e.point.z, teamColor(e.team), 'capture');
        if (e.mine) { C.discovery().stats.caps++; fanfare(); toast(`Captured for ${e.team}`, e.point.name, `Worth ${e.point.v} influence a second while you hold it.`); onDiscovery(checkAchievements(C.discovery(), spots)); }
        else if (e.prev && e.prev === C.team()) toast(`${e.team} took it`, `Your ${e.point.name}`, '', 'lost');
      }
    }
    markers.group.visible = C.isOn();
    const view = C.isOn() ? C.view() : null;
    if (view) markers.update(view, camera, dt);
    bursts.update(dt);
    hudT -= dt; renderT -= dt;
    if (hudT <= 0) { hudT = 0.2; hud(view || []); }
    if (open && renderT <= 0) { renderT = tab === 'discover' ? 2 : 0.5; render(); }
    saveT -= dt; if (dirty && saveT <= 0) { saveT = 5; save(); }
    toastTick(dt);
  }

  function simulate(seconds, step = 0.25) { // debug: fast-forward the season (you stand still)
    const now = Date.now();
    for (let t = 0, k = 0; t < seconds; t += step, k++) C.tick(step, { now: now + k * step * 1000, humans: [{ team: C.team(), x: player.pos.x, z: player.pos.z }] });
    update(0, lastHour);
  }

  const stats = { spots: spots.length, points: layout.length, found: foundCount, markers: markers.stats, bursts: bursts.stats, on: () => C.isOn() };
  return { update, show, toggle: () => show(), isOpen: () => open, setTab, stats, simulate, layout, spots, conquest: C, toast, bursts,
    setOthers: f => { others = typeof f === 'function' ? f : () => []; } };
}

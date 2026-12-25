// net/index.js: "Play with friends", wired into the game. Online play with no game server: rooms meet through
// public Nostr relays and then talk peer to peer over WebRTC (net/trystero.js). Everything is optional and one tap
// away from leaving; nothing here blocks free roaming.
//
//   const net = createNet({ THREE, scene, camera, player, game, data, start })   start(): leave the title, play
//   net.update(dt, playing)   every frame (also on the title: friends stay drawn)
//   net.join(code, via?) / net.create() / net.leave()     net.state() -> 'off' | 'joining' | 'on' | 'error'
//   net.stats                 counts for toolkit.info: peers, poses in/out, merges, drops
// URL: ?room=CODE opens the join screen with the code filled in (with ?play it joins at once).
// UI: a section at the top of the game panel (#g-net), a title-screen button (#btn-friends) and screen, a room chip
// in the HUD (open / leave), name tags over friends. Name saved locally as btb.netname.
import { roomCode, parseCode, shareLink, defaultName, cleanName, NAME_MAX } from './rooms.js';
import { boundsOf, encodePose, POSE_MS, EMOTES } from './protocol.js';
import { createSession } from './session.js';
import { createGameSync } from './sync.js';
import { createRemotes } from './remote.js';
import { TEAMS } from '../game/spots.js';

export const SITE = 'https://thanmayroobanathans.github.io/vit-sim/';
const PRIVACY = 'Peer-to-peer play shares your IP address with people in the room, so share codes only with friends.';
const ICON = { wave: '👋', cheer: '🎉' };
const CSS = `
#net-tags { position: fixed; inset: 0; pointer-events: none; z-index: 4; overflow: hidden; }
.net-tag { position: absolute; left: 0; top: 0; display: flex; gap: 5px; align-items: center; padding: 3px 8px; border-radius: 10px;
  background: rgba(16,14,12,.6); border: 1.5px solid rgba(255,245,234,.22); color: #fff8ef; font: 600 12px/1.25 system-ui, sans-serif;
  white-space: nowrap; will-change: transform; text-shadow: 0 1px 2px rgba(0,0,0,.5); }
.net-tag[hidden], #net-chip[hidden], #net [hidden], #g-net [hidden] { display: none !important; }
.net-tag i { width: 8px; height: 8px; border-radius: 50%; } .net-tag em { font-style: normal; color: #ffd24a; } .net-tag em:empty { display: none; }
#g-net { flex: none; max-height: 42vh; overflow-y: auto; margin-top: 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: rgba(255,245,234,.04); }
#g-net .n-row, #net .n-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
#g-net .n-row b { font-size: 14px; margin-right: auto; } #g-net button, #net .n-row button { min-height: 40px; padding: 6px 12px; }
#g-net input, #net input { min-height: 40px; box-sizing: border-box; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--line);
  background: rgba(0,0,0,.25); color: inherit; font: inherit; min-width: 0; flex: 1; }
#g-net .n-code, #net .n-code { text-transform: uppercase; letter-spacing: .18em; font-weight: 700; max-width: 9.5em; }
#g-net .note, #net .note { font-size: 12px; opacity: .75; margin: 4px 0 0; }
#g-net ul { list-style: none; margin: 4px 0 6px; padding: 0; font-size: 13px; display: flex; flex-wrap: wrap; gap: 4px 12px; }
#g-net li i, #net-chip i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; background: #8a8; }
#g-net .n-link { font-size: 12px; opacity: .8; word-break: break-all; user-select: all; }
#topright #net-chip { display: flex; gap: 0; width: auto; } #topright #net-chip button { width: auto; padding: 0 10px; font-weight: 700; letter-spacing: .06em; display: flex; align-items: center; white-space: nowrap; }
#topright #net-chip .n-leave { padding: 0 9px; margin-left: 2px; }
`;

export function createNet({ THREE, scene, camera, player, game, data, start = () => {}, connect = null }) {
  const $ = id => document.getElementById(id);
  const store = { get: k => { try { return localStorage.getItem(`btb.${k}`); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(`btb.${k}`, v); } catch { /* private */ } } };
  const style = document.createElement('style'); style.textContent = CSS; document.head.append(style);
  const tags = document.createElement('div'); tags.id = 'net-tags'; document.body.append(tags);
  const remotes = createRemotes({ THREE, scene, el: tags, teams: TEAMS });
  const C = game.conquest, teamIds = TEAMS.map(t => t.id), bounds = boundsOf(data?.terrain);
  const pointName = id => game.layout?.find(p => p.id === id)?.name || id;

  let st = 'off', code = '', err = '', session = null, sync = null, epoch = 0, booted = false;
  let name = cleanName(store.get('netname') || '') || defaultName();
  let sendT = 0, lastX = player.pos.x, lastZ = player.pos.z, pruneT = 0, chipKey = '', copied = 0;
  const humans = [];
  const stats = { state: () => st, peers: () => session?.peers.size || 0, remotes: remotes.stats, io: () => session?.stats || null, sync: () => sync?.stats || null };

  // ---- the room
  async function join(raw, via = connect) { // via: another transport factory (tests, a same-page demo)
    const c = parseCode(raw); if (!c) { err = 'That is not a room code: 6 letters, like KXRMTW.'; render(); return false; }
    if (st !== 'off') await leave(true);
    const my = ++epoch; code = c; st = 'joining'; err = ''; render();
    try {
      const transport = await (via || (await import('./trystero.js')).connect)(c);
      if (my !== epoch) { transport.leave(); return false; } // left (or switched room) while connecting
      session = createSession({ transport, bounds, pointIds: C.points().map(p => p.id), teamIds, onEvent });
      sync = createGameSync({ C, send: (s, to) => session.sendGame(s, to) });
      session.hello(name, player.getLook());
      st = 'on'; render(); return true;
    } catch (e) {
      if (my !== epoch) return false;
      st = 'error'; err = 'Could not reach the room. Check your connection and try again.'; console.warn('net: join failed', e?.message || e); render(); return false;
    }
  }
  async function leave(quiet = false) {
    epoch++; const s = session; session = null; sync?.dispose(); sync = null;
    remotes.clear(); humans.length = 0; st = 'off'; chipKey = '';
    if (!quiet) render();
    if (s) await s.leave();
  }
  const create = () => join(roomCode());

  function onEvent(kind, p, d) {
    if (kind === 'connect') { session.hello(name, player.getLook(), p.id); sync?.welcome(p.id); return; }
    if (kind === 'join') { remotes.add(p.id); remotes.setInfo(p.id, { name: p.name, team: null }); }
    else if (kind === 'hello') {
      remotes.setLook(p.id, p.look); remotes.setInfo(p.id, { name: p.name });
      if (!p.greeted) { p.greeted = true; game.toast?.('Friend joined', p.name, '', ''); }
    } else if (kind === 'leave') { remotes.remove(p.id); if (p.greeted) game.toast?.('Friend left', p.name, '', 'lost'); }
    else if (kind === 'emote') remotes.emote(p.id, `${ICON[d]} ${EMOTES[d]}`);
    else if (kind === 'cap') game.toast?.(`${p.name} captured`, pointName(d.p), `for ${d.t}`, '');
    else if (kind === 'game' && sync) {
      const r = sync.receive(d, p.id);
      if (r) { const t = r.on ? r.team : null; if (t !== p.team) { p.team = t; remotes.setInfo(p.id, { team: t }); } }
    }
    render();
  }
  C.onChange((reason, e) => { if (reason === 'capture' && e?.mine && session) session.cap(e.point.id, e.team); });
  game.setOthers?.(() => humans); // friends standing in rings push for their school in your season too

  function emote(kind) { if (session && EMOTES[kind]) { session.emote(kind); game.toast?.('You', `${ICON[kind]} ${EMOTES[kind]}`, '', ''); } }
  function link() { return shareLink(/^https?:$/.test(location.protocol) && !window.Capacitor && location.hostname !== 'localhost' ? location.href : SITE, code); }
  async function share() {
    const url = link(), text = `Join my room ${code} in the VIT Vellore Simulator`;
    if (navigator.share) { try { await navigator.share({ title: 'VIT Vellore Simulator', text, url }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); copied = performance.now(); } catch { /* the link is shown in the panel to copy by hand */ }
    render();
  }
  function setName(v) { const n = cleanName(v); if (!n || n === name) return; name = n; store.set('netname', n); if (session) session.hello(name, player.getLook()); }

  // ---- UI: the panel section, the title button and screen, the HUD chip
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sec = $('g-net');
  function panelHTML() {
    if (st === 'joining') return `<div class="n-row"><b>Joining room ${code}…</b><button data-net="leave">Cancel</button></div><p class="note">${PRIVACY}</p>`;
    if (st === 'on') {
      const ps = [...session.peers.values()].filter(p => p.hello);
      const who = ps.length ? `<ul>${ps.map(p => `<li><i style="background:${TEAMS.find(t => t.id === p.team)?.color || '#9aa'}"></i>${esc(p.name)}${p.team ? ` · ${p.team}` : ''}</li>`).join('')}</ul>` : '<p class="note">Waiting for friends: send them the code or the link.</p>';
      return `<div class="n-row"><b>Room ${code}</b><button data-net="share">${performance.now() - copied < 2500 ? 'Link copied' : 'Share link'}</button><button data-net="leave">Leave</button></div>
        ${who}<div class="n-row"><button data-net="wave">${ICON.wave} Wave</button><button data-net="cheer">${ICON.cheer} Cheer</button></div>
        <div class="n-link">${esc(link())}</div><p class="note">${PRIVACY}</p>`;
    }
    return `<div class="n-row"><b>Play with friends</b><button data-net="create">Create room</button></div>
      <div class="n-row"><input class="n-code" id="g-net-code" placeholder="Code" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room code"><button data-net="join">Join</button>
      <input id="g-net-name" value="${esc(name)}" maxlength="${NAME_MAX}" aria-label="Your name" title="Your name"></div>
      ${err ? `<p class="note" role="alert">${esc(err)}</p>` : ''}<p class="note">${PRIVACY}</p>`;
  }
  let lastHTML = '';
  function render() { // only when it changes, so a button never vanishes under a finger mid-tap
    const h = sec && !sec.contains(document.activeElement) ? panelHTML() : lastHTML;
    if (h !== lastHTML) { sec.innerHTML = h; lastHTML = h; }
    chip();
  }
  sec?.addEventListener('click', e => {
    const b = e.target.closest('button[data-net]'); if (!b) return;
    const a = b.dataset.net;
    if (a === 'create') create(); else if (a === 'join') join($('g-net-code')?.value || '');
    else if (a === 'leave') leave(); else if (a === 'share') share(); else emote(a);
  });
  sec?.addEventListener('change', e => { if (e.target.id === 'g-net-name') setName(e.target.value); });
  sec?.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'g-net-code') join(e.target.value); });
  sec?.addEventListener('focusout', () => setTimeout(() => { if (!sec.contains(document.activeElement)) render(); }, 0));

  // the HUD chip: the room code and how many are here (tap: the panel), and ✕ to leave
  const chipEl = document.createElement('div'); chipEl.id = 'net-chip'; chipEl.hidden = true;
  chipEl.innerHTML = '<button class="n-open" aria-label="Room"></button><button class="n-leave" aria-label="Leave the room">✕</button>';
  $('topright')?.prepend(chipEl);
  chipEl.querySelector('.n-open').addEventListener('click', () => game.show(true));
  chipEl.querySelector('.n-leave').addEventListener('click', () => leave());
  function chip() {
    const n = session ? [...session.peers.values()].filter(p => p.hello).length : 0, key = `${st}|${code}|${n}`;
    if (key === chipKey) return; chipKey = key;
    chipEl.hidden = st === 'off' || st === 'error';
    chipEl.querySelector('.n-open').innerHTML = `<i style="background:${st === 'on' ? '#5fd38a' : '#ffd24a'}"></i>${code}${st === 'on' ? ` · ${n + 1}` : '…'}`;
  }

  // the title screen's "Play with friends"
  const screenEl = document.createElement('div'); screenEl.id = 'net'; screenEl.className = 'screen'; screenEl.hidden = true;
  screenEl.innerHTML = `<div class="panel"><h2>Play with friends</h2>
    <p>Walk and ride around campus together, and play Campus Conquest on the same school or rival ones. No accounts.</p>
    <fieldset><legend>Your name</legend><div class="n-row"><input id="net-name" maxlength="${NAME_MAX}" autocomplete="off"></div></fieldset>
    <fieldset><legend>Start a room</legend><div class="n-row"><button id="net-create" class="primary">Create a room</button></div></fieldset>
    <fieldset><legend>Or join a friend's</legend><div class="n-row"><input id="net-code" class="n-code" placeholder="Code" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false"><button id="net-join">Join</button></div>
    <p class="note" id="net-err" role="alert" hidden></p></fieldset>
    <p class="note">${PRIVACY}</p><button id="net-back">Back</button></div>`;
  document.body.append(screenEl);
  const titleScreen = on => { screenEl.hidden = !on; if ($('title')) $('title').hidden = on; if (on) { $('net-name').value = name; } };
  $('btn-friends')?.addEventListener('click', () => titleScreen(true));
  $('net-back').addEventListener('click', () => titleScreen(false));
  const go = c => { setName($('net-name').value); if (!parseCode(c)) { const e = $('net-err'); e.hidden = false; e.textContent = 'That is not a room code: 6 letters, like KXRMTW.'; return; } screenEl.hidden = true; start(); join(c); };
  $('net-create').addEventListener('click', () => go(roomCode()));
  $('net-join').addEventListener('click', () => go($('net-code').value));
  $('net-code').addEventListener('keydown', e => { if (e.key === 'Enter') go(e.target.value); });
  render();

  // ---- per frame
  function update(dt, playing) {
    if (!booted) { // the first frame: the title is up by now, so a ?room= link can open the join screen over it
      booted = true;
      const c = parseCode(new URLSearchParams(location.search).get('room') || '');
      if (c) { if (playing) join(c); else { titleScreen(true); $('net-code').value = c; $('net-join').classList.add('primary'); $('net-create').classList.remove('primary'); } }
    }
    if (st !== 'on' || !session) return;
    const now = performance.now(), ps = player.state;
    if (playing && now - sendT >= POSE_MS) {
      const el = Math.max(0.001, (now - sendT) / 1000), walked = Math.hypot(player.pos.x - lastX, player.pos.z - lastZ);
      sendT = now; lastX = player.pos.x; lastZ = player.pos.z;
      session.pose(encodePose(now, { x: player.pos.x, y: player.pos.y, z: player.pos.z, yaw: ps.yaw, speed: ps.bike ? ps.v : walked < 5 ? walked / el : 0,
        onGround: ps.ground, riding: ps.bike, vy: ps.vy, crank: ps.crank || 0, turn: ps.turn || 0 }));
    }
    sync?.tick(Date.now());
    if ((pruneT -= dt) <= 0) { pruneT = 2; session.prune(30000); }
    humans.length = 0;
    remotes.update(dt, camera, id => {
      const p = session.peers.get(id), s = p?.track.sample(now);
      if (s && p.team) humans.push({ team: p.team, x: s.x, z: s.z });
      return s;
    });
    chip();
  }

  return { update, join, create, leave, emote, share, state: () => st, code: () => code, stats, remotes, get session() { return session; } };
}

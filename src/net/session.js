// net/session.js: one room's peers and messages, independent of how they travel. Pure: no DOM, no three.js, so node
// tests drive it with an in-memory transport (createHub below) and the game uses Trystero (trystero.js).
//
//   const s = createSession({ transport, bounds, pointIds, teamIds, onEvent, now? })
//   s.hello(name, look)      tell everyone (or one new peer) who you are
//   s.pose(ms, pose)         send your pose (the caller paces it: POSE_MS)
//   s.emote(kind) / s.cap(pointId, team) / s.sendGame(state, peerId?)
//   s.peers                  Map id -> { id, name, look, team, track, seen, hello }
//   s.leave()
// onEvent(kind, peer, data): 'join' (first message from a peer), 'hello' (name/look), 'leave', 'emote', 'cap', 'game'.
//
// Transport: { send(type, data, peerId?), onMessage(cb(type, data, peerId)), onPeerJoin(cb(id)), onPeerLeave(cb(id)),
// leave() }. Everything received passes the rate limiter and a decoder first; failures are counted and dropped.
import { encodeHello, decodePose, decodeHello, decodeEmote, decodeCap, createLimiter, MAX_REMOTE, MAX_GAME_CHARS, TYPES } from './protocol.js';
import { createTrack } from './interp.js';

export function createSession({ transport, bounds, pointIds = [], teamIds = [], onEvent = () => {}, now = () => performance.now(), delay = 120 }) {
  const peers = new Map(), limiter = createLimiter();
  const stats = { in: 0, out: 0, dropped: 0, limited: 0 };
  const hasPeer = id => typeof id === 'string' && id.length > 0 && id.length <= 64;

  function peer(id, t) {
    let p = peers.get(id);
    if (!p) {
      if (peers.size >= MAX_REMOTE) return null; // a full room: extra peers are not drawn
      p = { id, name: 'Student', look: null, team: null, track: createTrack({ delay }), seen: t, hello: false };
      peers.set(id, p); onEvent('join', p);
    }
    p.seen = t; return p;
  }
  function drop(id) {
    const p = peers.get(id); if (!p) return;
    peers.delete(id); limiter.forget(id); onEvent('leave', p);
  }

  transport.onMessage((type, data, from) => {
    const t = now();
    if (!hasPeer(from) || !TYPES.includes(type)) { stats.dropped++; return; }
    if (!limiter.allow(from, type, t)) { stats.limited++; return; }
    let ok = false;
    if (type === 'p') { const d = decodePose(data, bounds); if (d) { const p = peer(from, t); if (p) p.track.push(d, t); ok = true; } }
    else if (type === 'h') { const d = decodeHello(data); if (d) { const p = peer(from, t); if (p) { p.name = d.name; p.look = d.look; p.hello = true; onEvent('hello', p); } ok = true; } }
    else if (type === 'e') { const d = decodeEmote(data); if (d) { const p = peer(from, t); if (p) onEvent('emote', p, d); ok = true; } }
    else if (type === 'c') { const d = decodeCap(data, pointIds, teamIds); if (d) { const p = peer(from, t); if (p) onEvent('cap', p, d); ok = true; } }
    else if (type === 'g') {
      let size = Infinity; try { size = JSON.stringify(data).length; } catch { /* cyclic or huge: drop */ }
      if (size <= MAX_GAME_CHARS) { const p = peer(from, t); if (p) onEvent('game', p, data); ok = true; }
    }
    if (ok) stats.in++; else stats.dropped++;
  });
  transport.onPeerJoin(id => { if (hasPeer(id)) onEvent('connect', { id }); });
  transport.onPeerLeave(id => drop(id));

  const send = (type, data, to) => { stats.out++; try { return transport.send(type, data, to); } catch (e) { console.warn('net: send failed', e?.message); } };
  return {
    peers, stats,
    hello: (name, look, to) => send('h', encodeHello(name, look), to),
    pose: arr => send('p', arr),
    emote: kind => send('e', kind),
    cap: (p, t) => send('c', { p, t }),
    sendGame: (state, to) => send('g', state, to),
    drop,
    // peers silent for `ms` (a closed laptop lid, a lost connection the transport hasn't noticed) are removed
    prune(ms = 15000) { const t = now(); for (const p of [...peers.values()]) if (t - p.seen > ms) drop(p.id); },
    leave() { for (const id of [...peers.keys()]) drop(id); return transport.leave(); },
  };
}

// An in-memory "relay" for tests and for a same-page demo: every transport joined to one hub hears the others.
export function createHub() {
  const members = new Map();
  let n = 0;
  return {
    join() {
      const id = `m${++n}`, h = { msg: [], join: [], leave: [] };
      for (const [oid, o] of members) queueMicrotask(() => { o.join.forEach(cb => cb(id)); h.join.forEach(cb => cb(oid)); });
      members.set(id, h);
      const deliver = (to, type, data) => { const m = members.get(to); if (m) m.msg.forEach(cb => cb(type, JSON.parse(JSON.stringify(data)), id)); };
      return {
        id,
        send(type, data, to) { if (to) deliver(to, type, data); else for (const oid of members.keys()) if (oid !== id) deliver(oid, type, data); },
        onMessage: cb => h.msg.push(cb), onPeerJoin: cb => h.join.push(cb), onPeerLeave: cb => h.leave.push(cb),
        leave() { members.delete(id); for (const o of members.values()) o.leave.forEach(cb => cb(id)); return Promise.resolve(); },
        raw: (type, data, from) => h.msg.forEach(cb => cb(type, data, from)), // tests: inject anything, as a peer could
      };
    },
  };
}

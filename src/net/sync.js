// net/sync.js: Campus Conquest shared between friends. Pure glue over conquest.js's multiplayer contract.
//
//   const g = createGameSync({ C, send, now?, interval? })   C: { getState, applyRemote, onChange, points, isOn, VERSION, SQUADS }
//   g.tick(ms)            call often: broadcasts at ~2 Hz while Conquest is on, at once after a capture, school or
//                         season change, and every 10 s otherwise (so friends keep knowing your school)
//   g.welcome(peerId)     send the whole state to a peer that just joined
//   g.receive(raw, peer)  check a friend's state (protocol.cleanGame) and merge it (last-writer-wins per point)
//   g.dispose()
//
// How friends' games agree without a server: every peer runs the season itself, with every player standing in a
// ring (its own and its friends', from their poses) pushing in it, so the simulations see the same pressure. Points
// carry the time they last changed and the writer; merges keep the newer one per point, score row and rival AI, so
// all peers converge on the same owners. Friends on the same school push together; rival schools against each other.
import { compactGame, cleanGame } from './protocol.js';
import { TEAMS } from '../game/spots.js';

export function createGameSync({ C, send, now = () => Date.now(), interval = 500, idle = 10000 }) {
  const teamIds = TEAMS.map(t => t.id);
  let pending = true, urgent = false, last = -Infinity;
  const stats = { sent: 0, merged: 0, rejected: 0, changed: 0 };
  const off = C.onChange(reason => {
    if (reason === 'remote' || reason === 'tick') return; // merges are not re-broadcast: every peer hears every peer
    pending = true;
    if (reason !== 'discovery') urgent = true;
  });
  function flush(to) { stats.sent++; send(compactGame(C.getState()), to); }
  return {
    stats,
    tick(t = now()) {
      const due = C.isOn() ? interval : idle;
      if (urgent || (pending && t - last >= interval) || t - last >= due) { flush(); last = t; pending = urgent = false; }
    },
    welcome(peerId) { flush(peerId); },
    receive(raw, peerId) {
      const ids = C.points().map(p => p.id);
      const s = cleanGame(raw, { version: C.VERSION, pointIds: ids, teamIds, n: ids.length, squads: C.SQUADS, now: now() });
      if (!s) { stats.rejected++; return false; }
      const mine = C.getState().pid, from = s.pid === mine ? `${s.pid}~${String(peerId).slice(0, 8)}` : s.pid; // two tabs of one browser share a pid
      stats.merged++;
      const changed = C.applyRemote(s, from, now());
      if (changed) stats.changed++;
      return { changed, team: s.team, on: s.on, from };
    },
    dispose() { off(); },
  };
}

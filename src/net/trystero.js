// net/trystero.js: the session transport over WebRTC, found through public Nostr relays (Trystero, MIT,
// github.com/dmotz/trystero, vendored in vendor/trystero/ by esbuild). No game server: the relays only carry the
// encrypted handshake; poses and game state then go peer to peer. Loaded only when a player joins a room.
//
//   const t = await connect(code)   -> a transport for session.js: { send, onMessage, onPeerJoin, onPeerLeave, leave }
import { APP_ID, topic } from './rooms.js';
import { TYPES } from './protocol.js';

// Relays both peers try; a room works if they share any one that answers. Reachable from India and Europe.
export const RELAYS = ['wss://nos.lol', 'wss://relay.damus.io', 'wss://relay.primal.net'];

export async function connect(code, { relays = RELAYS } = {}) {
  const { joinRoom } = await import('../../vendor/trystero/trystero.js');
  const room = joinRoom({
    appId: APP_ID, identity: 'none', maxUsers: 12, maxReceiveBytes: 64 * 1024,
    relayConfig: { urls: relays, redundancy: relays.length, warnOnRelayFailure: false },
  }, topic(code));
  const actions = Object.fromEntries(TYPES.map(k => [k, room.makeAction(k)]));
  return {
    room,
    send(type, data, to) { actions[type].send(data, to ? { target: to } : undefined).catch(() => {}); },
    onMessage(cb) { for (const k of TYPES) actions[k].onMessage((data, ctx) => cb(k, data, ctx?.peerId)); },
    onPeerJoin(cb) { room.onPeerJoin(ctx => cb(ctx.peerId)); },
    onPeerLeave(cb) { room.onPeerLeave(ctx => cb(ctx.peerId)); },
    leave() { return room.leave().catch(() => {}); },
  };
}

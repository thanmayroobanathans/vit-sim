// net/protocol.js: what peers send each other, and the checks on everything that arrives. Pure: no DOM, no three.js.
// A message from a peer is untrusted: each decoder takes only known keys, rejects non-finite numbers and wrong
// types, clamps every value to its range and cuts every string; anything malformed decodes to null and is dropped.
// Nothing received is ever evaluated or put into HTML.
//
// Messages (one Trystero action each; names are short because the wire caps them):
//   h  hello   { v, name, look }                 on join, and again when the name or look changes
//   p  pose    [ms, x, y, z, yaw, speed, flags, vy, crank, turn]   ~11 Hz; flags: 1 on the ground, 2 riding
//   g  game    Campus Conquest state (compactGame)                  ~2 Hz while playing it, on change, on join
//   c  cap     { p: point id, t: school }        "I just captured this" (for a toast; the state itself comes in g)
//   e  emote   'wave' | 'cheer'
import { sanitizeLook } from '../student.js';
import { cleanName } from './rooms.js';

export const PROTO = 1;
export const TYPES = ['h', 'p', 'g', 'c', 'e'];
export const EMOTES = { wave: 'waves', cheer: 'cheers' };
export const MAX_REMOTE = 11;        // drawn remote players (12 in a room with you)
export const POSE_MS = 90;           // ~11 Hz
export const MAX_GAME_CHARS = 24000; // a Conquest state is ~4 KB; anything far bigger is not one
export const SKEW_MS = 30000;        // a peer's clock may run this far ahead before its timestamps are cut back

const fin = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const TAU = Math.PI * 2;
const wrapPi = a => a - TAU * Math.floor((a + Math.PI) / TAU);

// The world box from the baked terrain grid (data.terrain: x0, z0, dx, dz, nx, nz), plus a margin.
export function boundsOf(t, margin = 150) {
  if (!t || ![t.x0, t.z0, t.dx, t.dz, t.nx, t.nz].every(fin)) return { minX: -3000, maxX: 3000, minZ: -3000, maxZ: 3000, minY: -100, maxY: 800 };
  const x1 = t.x0 + t.dx * (t.nx - 1), z1 = t.z0 + t.dz * (t.nz - 1);
  return { minX: Math.min(t.x0, x1) - margin, maxX: Math.max(t.x0, x1) + margin, minZ: Math.min(t.z0, z1) - margin, maxZ: Math.max(t.z0, z1) + margin, minY: -100, maxY: 800 };
}

// ---- pose
export function encodePose(ms, p) {
  const flags = (p.onGround ? 1 : 0) | (p.riding ? 2 : 0);
  return [Math.round(ms), r2(p.x), r2(p.y), r2(p.z), r3(wrapPi(p.yaw)), r2(clamp(p.speed, 0, 20)), flags,
    r2(clamp(p.vy, -40, 20)), r3(((p.crank % TAU) + TAU) % TAU), r3(clamp(p.turn, -3, 3))];
}
export function decodePose(a, B) {
  if (!Array.isArray(a) || a.length < 8 || a.length > 10) return null;
  for (let i = 0; i < a.length; i++) if (!fin(a[i])) return null;
  const crank = a.length > 8 ? a[8] : 0, turn = a.length > 9 ? a[9] : 0;
  return {
    ms: clamp(a[0], 0, 1e13), x: clamp(a[1], B.minX, B.maxX), y: clamp(a[2], B.minY, B.maxY), z: clamp(a[3], B.minZ, B.maxZ),
    yaw: wrapPi(clamp(a[4], -100, 100)), speed: clamp(a[5], 0, 20), onGround: !!(a[6] & 1), riding: !!(a[6] & 2),
    vy: clamp(a[7], -40, 20), crank: ((clamp(crank, -100, 100) % TAU) + TAU) % TAU, turn: clamp(turn, -3, 3),
  };
}

// ---- hello, emote, capture
export const encodeHello = (name, look) => ({ v: PROTO, name, look });
export function decodeHello(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.v !== PROTO) return null;
  const look = o.look && typeof o.look === 'object' && !Array.isArray(o.look) ? o.look : {};
  return { name: cleanName(o.name) || 'Student', look: sanitizeLook(look) };
}
export const decodeEmote = e => typeof e === 'string' && Object.hasOwn(EMOTES, e) ? e : null;
export function decodeCap(o, pointIds, teamIds) {
  if (!o || typeof o !== 'object' || !pointIds.includes(o.p) || !teamIds.includes(o.t)) return null;
  return { p: o.p, t: o.t };
}

// ---- Campus Conquest state (conquest.js getState shape), both ways
// Out: only what applyRemote reads; the school only while you play it (so friends' games don't treat a school
// you picked but switched off as human-played). In: the same shape rebuilt from scratch with every value checked.
export function compactGame(s) {
  return { v: s.v, pid: s.pid, team: s.on ? s.team : null, on: !!s.on, points: s.points, scores: s.scores, ai: s.ai,
    discovery: { found: Object.fromEntries(Object.keys(s.discovery?.found || {}).slice(0, 80).map(k => [k, 1])) } };
}

const short = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
const nums = (a, n, lo, hi) => Array.isArray(a) && a.length === n && a.every(fin) ? a.map(v => clamp(v, lo, hi)) : null;
export function cleanGame(s, { version, pointIds, teamIds, n, squads = 8, now = Date.now() }) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || s.v !== version || typeof s.pid !== 'string') return null;
  const pid = short(s.pid, 40); if (!pid) return null;
  const tmax = now + SKEW_MS, time = v => fin(v) ? clamp(v, 0, tmax) : null;
  const teamOrNull = v => teamIds.includes(v) ? v : null;
  const out = { v: version, pid, team: s.on ? teamOrNull(s.team) : null, on: !!s.on, points: {}, scores: {}, ai: {}, discovery: { found: {} } };
  const P = s.points && typeof s.points === 'object' ? s.points : {};
  for (const id of pointIds) {
    const p = P[id]; if (!p || typeof p !== 'object') continue;
    const t = time(p.t); if (t === null) continue;
    out.points[id] = { owner: teamOrNull(p.owner), cap: teamOrNull(p.cap), prog: fin(p.prog) ? clamp(p.prog, 0, 1) : 0, t, by: short(p.by, 40) };
  }
  const S = s.scores && typeof s.scores === 'object' ? s.scores : {}, A = s.ai && typeof s.ai === 'object' ? s.ai : {};
  for (const id of teamIds) {
    const r = S[id];
    if (r && typeof r === 'object' && time(r.t) !== null) out.scores[id] = { inf: fin(r.inf) ? clamp(r.inf, 0, 1e10) : 0, caps: fin(r.caps) ? clamp(Math.round(r.caps), 0, 1e7) : 0, t: time(r.t) };
    const a = A[id];
    if (!a || typeof a !== 'object' || time(a.t) === null) continue;
    const w = nums(a.w, n, 0, 1), obar = nums(a.obar, n, 0, 1e6), sq = nums(a.squads, n, 0, squads);
    if (!w || !obar || !sq) continue;
    out.ai[id] = { kind: a.kind === 'fp' ? 'fp' : 'mwu', w, obar, n: fin(a.n) ? clamp(Math.round(a.n), 0, 1e9) : 0, squads: sq.map(Math.round), t: time(a.t) };
  }
  const F = s.discovery?.found;
  if (F && typeof F === 'object') for (const k of Object.keys(F).slice(0, 80)) if (typeof k === 'string' && k.length <= 40) out.discovery.found[k] = 1;
  return out;
}

// ---- rate limits: a token bucket per peer and message type; a flood is dropped, not queued
export const RATES = { h: [1, 4], p: [20, 30], g: [4, 8], c: [2, 4], e: [1, 3] }; // [per second, burst]
export function createLimiter(rates = RATES) {
  const buckets = new Map();
  return {
    allow(peer, type, now) {
      const r = rates[type]; if (!r) return false;
      const k = `${peer}|${type}`; let b = buckets.get(k);
      if (!b) { b = { tokens: r[1], t: now }; buckets.set(k, b); }
      b.tokens = Math.min(r[1], b.tokens + (now - b.t) / 1000 * r[0]); b.t = now;
      if (b.tokens < 1) return false;
      b.tokens -= 1; return true;
    },
    forget(peer) { for (const k of buckets.keys()) if (k.startsWith(`${peer}|`)) buckets.delete(k); },
  };
}

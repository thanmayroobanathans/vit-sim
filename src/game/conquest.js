// conquest.js: the game state of the VIT layer (Campus Conquest and Discover VIT) as one plain JSON-safe object, and
// the season's clock. No three.js, no DOM: runs in node for tests and, later, on a server.
//
// Multiplayer contract (the next wave adds online play with friends):
//   getState()                     -> a JSON-safe deep copy of everything: points, scores, rival AIs, discovery
//   applyRemote(state, fromPlayer) -> merge a friend's getState(): last-writer-wins per point (and per score row and
//                                     per rival AI) by timestamp, ties to the larger writer id; returns true if changed
//   onChange(cb)                   -> cb(reason, detail) on 'tick' (once per second while on), 'capture', 'remote',
//                                     'team', 'toggle', 'reset', 'load', 'discovery'; returns an unsubscribe function
//
// Rival schools (every school no human plays) are AI players. Each has SQUADS squads of SQUAD pressure. Every
// REDEPLOY_S seconds it looks at what everyone else actually put on each point over the last epoch (other schools'
// squads and the players standing in rings), updates its mixed strategy by multiplicative weights or fictitious play
// (blotto.js: a lottery Colonel Blotto game), and sends its squads to points drawn from that mixed strategy with a
// seeded generator (deterministic). So they pile onto valuable, lightly held points and drift away from crowded ones.
import { TEAMS } from './spots.js';
import { stepPoint, mergePoints, newer, freshPoint, RING, PLAYER_PRESSURE, contested } from './capture.js';
import { mwuStep, fpStep } from './blotto.js';
import { freshDiscovery, sanitizeDiscovery } from './discovery.js';

export const VERSION = 1;
export const SQUADS = 4, SQUAD = 0.5;   // a rival school's effort: 4 squads of half a player each
export const REDEPLOY_S = 15;           // seconds between a rival's decisions
export const MWU = { eta: 0.6, gamma: 0.06 }, FP = { alphaMin: 0.15 };

const listeners = new Set();
let layout = [];       // [{ id, name, x, z, v }]: where the points are (from the map), not part of the state
let G = null;
let last = { press: {}, humansAt: {} }; // derived each tick, for the UI and markers
let acc = 0, sinceEmit = 0;

const ids = () => layout.map(p => p.id);
export const randomId = () => 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const aiKind = team => TEAMS.findIndex(t => t.id === team) % 2 ? 'fp' : 'mwu';
const freshAI = (team, n) => ({ kind: aiKind(team), w: new Array(n).fill(1 / n), obar: new Array(n).fill(0), n: 0, squads: new Array(n).fill(0), t: 0 });

function fresh(pid = randomId()) {
  return { v: VERSION, pid, team: null, on: false, season: 1, clock: 0, epoch: 0,
    points: {}, scores: {}, ai: {}, obs: {}, friends: {}, discovery: freshDiscovery() };
}

G = fresh();

function emit(reason, detail) { for (const cb of listeners) { try { cb(reason, detail); } catch (e) { console.error(e); } } }
export function onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }

export function getState() { return JSON.parse(JSON.stringify(G)); }

// Make the state match the layout: every point has a row, every school a score row, every rival an AI.
function fit(now = 0) {
  const n = layout.length;
  for (const id of ids()) if (!G.points[id]) G.points[id] = freshPoint();
  for (const t of TEAMS) {
    if (!G.scores[t.id]) G.scores[t.id] = { inf: 0, caps: 0, t: 0 };
    const a = G.ai[t.id];
    if (!a || a.w?.length !== n) G.ai[t.id] = freshAI(t.id, n);
  }
  if (!Array.isArray(G.obs?.[TEAMS[0].id]) || G.obs[TEAMS[0].id].length !== n) G.obs = Object.fromEntries(TEAMS.map(t => [t.id, new Array(n).fill(0)]));
  return now;
}

export function init(points, { pid } = {}) {
  layout = points.map(p => ({ id: p.id, name: p.name, x: p.x, z: p.z, v: p.v }));
  if (pid) G.pid = pid;
  fit();
}

const num = (v, d = 0) => Number.isFinite(v) ? v : d;
const arr = (a, n, d = 0) => Array.from({ length: n }, (_, j) => num(a?.[j], d));
// Load a saved state (from localStorage or a server). Returns true if it was usable.
export function load(s) {
  if (!s || typeof s !== 'object' || s.v !== VERSION) return false;
  const g = fresh(typeof s.pid === 'string' && s.pid ? s.pid : G.pid), n = layout.length;
  g.team = TEAMS.some(t => t.id === s.team) ? s.team : null; g.on = !!s.on && !!g.team;
  g.season = num(s.season, 1); g.clock = num(s.clock); g.epoch = num(s.epoch);
  mergePoints(g.points, s.points);
  for (const t of TEAMS) {
    const r = s.scores?.[t.id]; if (r) g.scores[t.id] = { inf: num(r.inf), caps: num(r.caps), t: num(r.t) };
    const a = s.ai?.[t.id];
    if (a && a.w?.length === n) g.ai[t.id] = { kind: a.kind === 'fp' ? 'fp' : 'mwu', w: arr(a.w, n, 1 / n), obar: arr(a.obar, n), n: num(a.n), squads: arr(a.squads, n).map(v => Math.max(0, Math.round(v))), t: num(a.t) };
  }
  g.friends = s.friends && typeof s.friends === 'object' ? JSON.parse(JSON.stringify(s.friends)) : {};
  g.discovery = sanitizeDiscovery(s.discovery);
  G = g; fit(); emit('load');
  return true;
}

export function applyRemote(state, fromPlayerId, now = Date.now()) {
  if (!state || typeof state !== 'object' || !fromPlayerId || fromPlayerId === G.pid) return false;
  let changed = mergePoints(G.points, state.points);
  for (const t of TEAMS) {
    const r = state.scores?.[t.id], l = G.scores[t.id];
    if (r && Number.isFinite(r.t) && (!l || r.t > l.t)) { G.scores[t.id] = { inf: num(r.inf), caps: num(r.caps), t: r.t }; changed = true; }
    const a = state.ai?.[t.id], la = G.ai[t.id];
    if (a && Number.isFinite(a.t) && a.w?.length === layout.length && (!la || a.t > la.t)) {
      const n = layout.length;
      G.ai[t.id] = { kind: a.kind === 'fp' ? 'fp' : 'mwu', w: arr(a.w, n, 1 / n), obar: arr(a.obar, n), n: num(a.n), squads: arr(a.squads, n).map(v => Math.max(0, Math.round(v))), t: a.t };
      changed = true;
    }
  }
  G.friends[fromPlayerId] = { team: TEAMS.some(t => t.id === state.team) ? state.team : null, found: Object.keys(state.discovery?.found || {}).length, t: now };
  emit('remote', fromPlayerId);
  return changed;
}

export const isOn = () => G.on;
export const team = () => G.team;
export const points = () => layout;
export const discovery = () => G.discovery;
export const touch = (reason = 'discovery', detail) => emit(reason, detail);
export function setTeam(id) { if (!TEAMS.some(t => t.id === id) || id === G.team) return; G.team = id; emit('team', id); }
export function setEnabled(on) { on = !!on && !!G.team; if (on === G.on) return; G.on = on; emit('toggle', on); }
export function reset() { // a new season: scores, points and rivals start over; your school and discoveries stay
  const keep = { pid: G.pid, team: G.team, on: G.on, season: G.season + 1, discovery: G.discovery, friends: G.friends };
  G = Object.assign(fresh(keep.pid), keep); fit(); emit('reset');
}

// Teams a human plays (you, plus friends seen in the last minute): those schools have no AI.
function humanTeams(now) {
  const s = new Set(G.team ? [G.team] : []);
  for (const f of Object.values(G.friends)) if (f.team && now - f.t < 60000) s.add(f.team);
  return s;
}

// deterministic squad placement: mulberry32 seeded by season, epoch and school
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
export function deploy(x, budget, seed) { // squads per point drawn from the mixed strategy x (sums to budget)
  const r = rng(seed), out = new Array(x.length).fill(0), t = x.reduce((a, b) => a + b, 0) || 1;
  for (let k = 0; k < SQUADS; k++) {
    let u = r() * t, j = 0;
    while (j < x.length - 1 && u >= x[j]) { u -= x[j]; j++; }
    out[j]++;
  }
  return out;
}

// One rival decision for every AI school: learn from the last epoch's observed efforts, then redeploy.
function decide(now, humans) {
  const n = layout.length, values = layout.map(p => p.v), budget = SQUADS * SQUAD, T = Math.max(acc, 1e-6);
  const effort = id => humans.has(id) ? G.obs[id].map(v => v / T) : G.ai[id].squads.map(s => s * SQUAD);
  const all = TEAMS.map(t => effort(t.id));
  G.epoch++;
  TEAMS.forEach((t, i) => {
    if (humans.has(t.id)) return;
    const a = G.ai[t.id], O = new Array(n).fill(0);
    all.forEach((e, k) => { if (k !== i) for (let j = 0; j < n; j++) O[j] += e[j]; });
    let x;
    if (a.kind === 'fp') { const r = fpStep(a.obar, a.n, O, values, { budget, alphaMin: FP.alphaMin }); a.obar = r.obar; a.n = r.n; x = r.x; }
    else { const r = mwuStep(a.w, O, values, { budget, ...MWU }); a.w = r.w; a.n++; x = r.x; }
    if (a.kind === 'fp') { const s = x.reduce((p, q) => p + q, 0) || 1; a.w = x.map(v => v / s); }
    a.squads = deploy(x, budget, hash(`${G.season}:${G.epoch}:${t.id}`));
    a.t = now;
  });
  for (const t of TEAMS) G.obs[t.id].fill(0);
}

// Advance the season by dt seconds. humans: [{ team, x, z }] (you first). Returns events:
// { type: 'captured', point, team, prev, mine } where mine = you were in the ring for your school.
export function tick(dt, { now = Date.now(), humans = [] } = {}) {
  if (!G.on || !layout.length) return [];
  const ev = [], hum = humanTeams(now), n = layout.length;
  G.clock += dt; acc += dt; sinceEmit += dt;
  const press = {}, humansAt = {};
  layout.forEach((p, j) => {
    const pr = {};
    for (const t of TEAMS) if (!hum.has(t.id)) { const s = G.ai[t.id].squads[j]; if (s) pr[t.id] = s * SQUAD; }
    humans.forEach((h, k) => {
      if (!h.team || (h.x - p.x) ** 2 + (h.z - p.z) ** 2 > RING * RING) return;
      pr[h.team] = (pr[h.team] || 0) + PLAYER_PRESSURE; G.obs[h.team][j] += PLAYER_PRESSURE * dt;
      (humansAt[p.id] ||= []).push(k);
    });
    press[p.id] = pr;
    const pt = G.points[p.id], prev = pt.owner;
    if (stepPoint(pt, pr, dt, now, G.pid) === 'captured') {
      G.scores[pt.owner].caps++; G.scores[pt.owner].t = now;
      ev.push({ type: 'captured', point: p, team: pt.owner, prev, mine: pt.owner === G.team && (humansAt[p.id] || []).includes(0) });
    }
    if (pt.owner) { const s = G.scores[pt.owner]; s.inf += p.v * dt; s.t = now; }
  });
  last = { press, humansAt };
  if (acc >= REDEPLOY_S) { decide(now, hum); acc = 0; }
  for (const e of ev) emit('capture', e);
  if (sinceEmit >= 1) { sinceEmit = 0; emit('tick'); }
  return ev;
}

// For the UI and markers: each point with its state and the pressure on it right now.
export function view() {
  return layout.map(p => {
    const pt = G.points[p.id] || freshPoint(), pr = last.press[p.id] || {};
    return { ...p, owner: pt.owner, cap: pt.cap, prog: pt.prog, press: pr, contested: contested(pr), here: (last.humansAt[p.id] || []).includes(0) };
  });
}
export function standings() {
  const hum = humanTeams(Date.now()), held = {};
  for (const id of ids()) { const o = G.points[id]?.owner; if (o) held[o] = (held[o] || 0) + 1; }
  return TEAMS.map(t => ({ ...t, inf: G.scores[t.id]?.inf || 0, caps: G.scores[t.id]?.caps || 0, held: held[t.id] || 0,
    rule: t.id === G.team ? 'you' : hum.has(t.id) ? 'friends' : G.ai[t.id]?.kind, plan: G.ai[t.id]?.w || [] }))
    .sort((a, b) => b.inf - a.inf || b.held - a.held || (a.id < b.id ? -1 : 1));
}

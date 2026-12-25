// node --test tests/   src/net: room codes, the wire protocol and its checks, rate limits, interpolation, the
// session over an in-memory relay, and Campus Conquest shared between two players (two conquest.js instances)
import test from 'node:test';
import assert from 'node:assert/strict';
import { roomCode, parseCode, shareLink, defaultName, cleanName, isCode, ALPHABET, NAME_MAX } from '../src/net/rooms.js';
import { encodePose, decodePose, boundsOf, decodeHello, encodeHello, decodeEmote, decodeCap, cleanGame, compactGame, createLimiter, SKEW_MS, MAX_REMOTE } from '../src/net/protocol.js';
import { createTrack } from '../src/net/interp.js';
import { createSession, createHub } from '../src/net/session.js';
import { createGameSync } from '../src/net/sync.js';
import { TEAMS } from '../src/game/spots.js';
import { DEFAULT_LOOK } from '../src/student.js';

const B = boundsOf({ x0: -1000, z0: -800, dx: 10, dz: 10, nx: 201, nz: 161 }, 100); // x -1100..1100, z -900..900
const pose = (o = {}) => ({ x: 10, y: 2, z: -5, yaw: 0.5, speed: 2.1, onGround: true, riding: false, vy: 0, crank: 0, turn: 0, ...o });
const tick = () => new Promise(r => setTimeout(r, 0));

test('rooms: codes, links and names', () => {
  let k = 0; const seq = () => (k++ * 0.137) % 1;
  for (let i = 0; i < 50; i++) { const c = roomCode(); assert.ok(isCode(c), c); assert.equal(c.length, 6); for (const ch of c) assert.ok(ALPHABET.includes(ch)); }
  assert.equal(roomCode(() => 0.9999999), 'ZZZZZZ'); assert.ok(isCode(roomCode(seq)));
  assert.ok(!/[ILO]/.test(ALPHABET), 'no look-alike letters');
  assert.equal(parseCode(' kxr-mtw '), 'KXRMTW');
  assert.equal(parseCode('https://x.github.io/vit-sim/?room=KXRMTW&play'), 'KXRMTW');
  for (const bad of ['KXRMT', 'KXRMTWW', 'KXRM1W', 'KXRMOW', '', null, 42, 'x'.repeat(500)]) assert.equal(parseCode(bad), null, String(bad));
  const l = shareLink('http://127.0.0.1:8831/?play&debug&q=low&room=AAAAAA#x', 'KXRMTW');
  assert.equal(l, 'http://127.0.0.1:8831/?room=KXRMTW');
  assert.match(defaultName(() => 0.042), /^Student042$/);
  assert.equal(cleanName('  Aaroh\u202e\u0000  <b>T</b> '), 'Aaroh bT/b');
  assert.equal(cleanName('தமிழ் மாணவர்'), 'தமிழ் மாணவர்');
  assert.equal([...cleanName('😀'.repeat(40))].length, NAME_MAX);
  assert.equal(cleanName({}), ''); assert.equal(cleanName('\u200b\u200d'), '');
});

test('protocol: poses round-trip, and malformed or out-of-world ones are rejected or clamped', () => {
  const a = encodePose(1234.4, pose({ yaw: 7, crank: -1, riding: true, speed: 99 }));
  const d = decodePose(JSON.parse(JSON.stringify(a)), B);
  assert.equal(d.ms, 1234); assert.equal(d.x, 10); assert.equal(d.riding, true); assert.equal(d.onGround, true);
  assert.ok(Math.abs(d.yaw - (7 - 2 * Math.PI)) < 1e-3); assert.ok(d.crank >= 0 && d.crank < 2 * Math.PI); assert.equal(d.speed, 20);
  for (const bad of [null, {}, 'p', [1, 2, 3], [0, NaN, 0, 0, 0, 0, 1, 0], [0, '1', 0, 0, 0, 0, 1, 0], [0, Infinity, 0, 0, 0, 0, 1, 0], new Array(11).fill(0), [0, 1, 2, 3, 4, 5, 6, {}]])
    assert.equal(decodePose(bad, B), null, JSON.stringify(bad));
  const far = decodePose([0, 1e9, -1e9, -1e9, 1e6, -5, 3, 1e9], B);
  assert.deepEqual([far.x, far.y, far.z, far.speed, far.vy], [B.maxX, B.minY, B.minZ, 0, 20]);
  assert.ok(Math.abs(far.yaw) <= Math.PI);
  assert.deepEqual(boundsOf(null).minX, -3000);
});

test('protocol: hello, emotes and captures take known keys and values only', () => {
  const h = decodeHello({ ...encodeHello('Ravi<script>', { ...DEFAULT_LOOK, top: '#FF0000', evil: 'x', hairStyle: 'mohawk-of-doom' }), extra: 1 });
  assert.equal(h.name, 'Raviscript'); assert.equal(h.look.top, '#ff0000'); assert.equal(h.look.hairStyle, DEFAULT_LOOK.hairStyle);
  assert.ok(!('evil' in h.look)); assert.deepEqual(Object.keys(h).sort(), ['look', 'name']);
  assert.equal(decodeHello({ v: 2, name: 'x' }), null); assert.equal(decodeHello([1]), null); assert.equal(decodeHello('hi'), null);
  assert.equal(decodeHello({ v: 1, name: 5, look: [1] }).name, 'Student');
  assert.equal(decodeEmote('wave'), 'wave'); assert.equal(decodeEmote('toString'), null); assert.equal(decodeEmote('__proto__'), null); assert.equal(decodeEmote({}), null);
  assert.deepEqual(decodeCap({ p: 'library', t: 'SCOPE', x: 1 }, ['library'], ['SCOPE']), { p: 'library', t: 'SCOPE' });
  assert.equal(decodeCap({ p: 'nowhere', t: 'SCOPE' }, ['library'], ['SCOPE']), null);
});

test('protocol: a Conquest state is rebuilt from scratch: unknown points and schools dropped, values clamped', () => {
  const ids = ['library', 'gate'], teamIds = TEAMS.map(t => t.id), now = 1e12, n = 2;
  const opts = { version: 1, pointIds: ids, teamIds, n, squads: 4, now };
  const raw = { v: 1, pid: 'p1', team: 'SCOPE', on: true,
    points: { library: { owner: 'SCOPE', cap: 'HACKERS', prog: 7, t: now + 9e9, by: 'x'.repeat(99) }, gate: { owner: null, t: 'soon' }, mars: { owner: 'SCOPE', t: 1 } },
    scores: { SCOPE: { inf: -5, caps: 2.6, t: now }, NOPE: { inf: 1, t: 1 } },
    ai: { SENSE: { kind: 'evil', w: [0.5, 0.5], obar: [0, 1], squads: [9, 1.4], n: 3, t: now }, SMEC: { w: [1], obar: [0], squads: [0], t: now } },
    discovery: { found: { a: 1, b: 1 } }, friends: { x: 1 }, __proto__: { bad: 1 } };
  const s = cleanGame(raw, opts);
  assert.deepEqual(Object.keys(s.points), ['library']);
  assert.deepEqual(s.points.library, { owner: 'SCOPE', cap: null, prog: 1, t: now + SKEW_MS, by: 'x'.repeat(40) });
  assert.deepEqual(s.scores.SCOPE, { inf: 0, caps: 3, t: now }); assert.ok(!s.scores.NOPE);
  assert.deepEqual(s.ai.SENSE.squads, [4, 1]); assert.equal(s.ai.SENSE.kind, 'mwu'); assert.ok(!s.ai.SMEC, 'wrong-length arrays drop the row');
  assert.deepEqual(Object.keys(s.discovery.found), ['a', 'b']); assert.ok(!('friends' in s));
  assert.equal(cleanGame({ ...raw, team: 'SCOPE', on: false }, opts).team, null);
  for (const bad of [null, [], 'x', { ...raw, v: 2 }, { ...raw, pid: 7 }, { ...raw, pid: '' }]) assert.equal(cleanGame(bad, opts), null);
  const out = compactGame({ v: 1, pid: 'me', team: 'SAS', on: false, points: {}, scores: {}, ai: {}, obs: { big: 1 }, friends: {}, discovery: { found: { q: 1 }, stats: {} } });
  assert.equal(out.team, null); assert.ok(!('obs' in out) && !('friends' in out)); assert.deepEqual(out.discovery, { found: { q: 1 } });
});

test('protocol: the rate limiter lets a burst through, then the steady rate, per peer and type', () => {
  const L = createLimiter({ p: [10, 5] });
  let ok = 0; for (let i = 0; i < 20; i++) ok += L.allow('a', 'p', 0); assert.equal(ok, 5);
  assert.equal(L.allow('b', 'p', 0), true, 'another peer has its own bucket');
  assert.equal(L.allow('a', 'p', 50), false); assert.equal(L.allow('a', 'p', 100), true);
  ok = 0; for (let t = 1000; t < 2000; t += 10) ok += L.allow('a', 'p', t); assert.ok(ok >= 9 && ok <= 15, String(ok));
  assert.equal(L.allow('a', 'zz', 0), false, 'unknown types never pass');
});

test('interp: plays back ~delay behind, the short way round, extrapolates briefly, snaps on fast travel', () => {
  const tr = createTrack({ delay: 100, extrap: 200 }), lag = 5000; // sender clock 5 s behind ours, 40 ms network
  const at = (ms, o) => tr.push({ ...decodePose(encodePose(ms, pose(o)), B) }, ms + lag + 40);
  assert.equal(tr.sample(0), null);
  at(0, { x: 0, yaw: 3.0 }); at(100, { x: 1, yaw: -3.0 }); at(200, { x: 2, yaw: -3.0 });
  const s = tr.sample(150 + lag + 40 + 100); // render time = 150 in the sender's clock
  assert.ok(Math.abs(s.x - 1.5) < 1e-6, String(s.x));
  const m = tr.sample(50 + lag + 40 + 100);
  assert.ok(Math.abs(Math.abs(m.yaw) - Math.PI) < 0.02, `short way round: ${m.yaw}`);
  assert.equal(at(150, { x: 9 }), false, 'out of order is dropped'); assert.equal(at(200, { x: 9 }), false, 'duplicate dropped');
  const e = tr.sample(300 + lag + 40 + 100); assert.ok(Math.abs(e.x - 3) < 1e-6, `extrapolated ${e.x}`);
  const h = tr.sample(5000 + lag + 40 + 100); assert.ok(Math.abs(h.x - 4) < 1e-6, `held after extrap ${h.x}`);
  at(300, { x: 500 }); at(400, { x: 501 });
  const j = tr.sample(260 + lag + 40 + 100); assert.ok(j.x === 500, `snapped, not swept across: ${j.x}`);
});

test('session: peers hear each other over a relay; junk, floods and strangers are dropped', async () => {
  const hub = createHub(); let t = 1000; const now = () => t;
  const ev = { a: [], b: [] };
  const ta = hub.join(), tb = hub.join();
  const A = createSession({ transport: ta, bounds: B, pointIds: ['library'], teamIds: ['SCOPE'], now, onEvent: (k, p, d) => ev.a.push([k, p.id, d]) });
  const Bs = createSession({ transport: tb, bounds: B, pointIds: ['library'], teamIds: ['SCOPE'], now, onEvent: (k, p, d) => ev.b.push([k, p.id, d]) });
  await tick();
  assert.ok(ev.a.some(e => e[0] === 'connect') && ev.b.some(e => e[0] === 'connect'));
  A.hello('Asha', { ...DEFAULT_LOOK, top: '#123456' }); A.pose(encodePose(5, pose({ x: 3 }))); A.emote('wave'); A.cap('library', 'SCOPE');
  const pa = Bs.peers.get(ta.id);
  assert.equal(pa.name, 'Asha'); assert.equal(pa.look.top, '#123456'); assert.equal(pa.track.size, 1);
  assert.deepEqual(ev.b.filter(e => e[0] !== 'connect').map(e => e[0]), ['join', 'hello', 'emote', 'cap']);
  const before = Bs.stats.in;
  for (const [type, data] of [['p', 'x'], ['p', [0, NaN]], ['h', { v: 9 }], ['e', 'dance'], ['c', { p: 'x', t: 'SCOPE' }], ['zz', 1], ['g', { big: 'x'.repeat(30000) }]]) tb.raw(type, data, ta.id);
  tb.raw('h', { v: 1, name: 'x' }, ''); tb.raw('h', { v: 1, name: 'x' }, 'y'.repeat(99));
  assert.equal(Bs.stats.in, before); assert.ok(Bs.stats.dropped >= 9); assert.equal(Bs.peers.size, 1);
  for (let i = 0; i < 50; i++) A.pose(encodePose(10 + i, pose()));
  assert.ok(Bs.stats.limited > 10, `flood limited: ${Bs.stats.limited}`);
  for (let i = 0; i < MAX_REMOTE + 3; i++) tb.raw('e', 'wave', `stranger${i}`);
  assert.equal(Bs.peers.size, MAX_REMOTE, 'a full room draws no more peers');
  t += 40000; Bs.prune(30000); assert.equal(Bs.peers.size, 0, 'silent peers are pruned');
  t += 10; A.emote('cheer'); assert.equal(Bs.peers.size, 1, 'and come back when they speak');
  await A.leave(); assert.equal(Bs.peers.size, 0); assert.ok(ev.b.some(e => e[0] === 'leave'));
});

test('sync: a capture by one friend shows up for the other; older states never overwrite newer ones', async () => {
  const CA = await import('../src/game/conquest.js?a'), CB = await import('../src/game/conquest.js?b');
  const layout = [{ id: 'library', name: 'Library', x: 0, z: 0, v: 3 }, { id: 'gate', name: 'Main Gate', x: 400, z: 0, v: 1 }];
  CA.init(layout, { pid: 'pA' }); CB.init(layout, { pid: 'pB' });
  CA.setTeam('SCHEME'); CA.setEnabled(true); CB.setTeam('SCOPE'); CB.setEnabled(true);
  let clock = Date.now(); const now = () => clock;
  const wire = { a: [], b: [] };
  const SA = createGameSync({ C: CA, send: s => wire.a.push(JSON.parse(JSON.stringify(s))), now });
  const SB = createGameSync({ C: CB, send: s => wire.b.push(JSON.parse(JSON.stringify(s))), now });
  SA.tick(); SB.tick(); SB.receive(wire.a.pop(), 'peerA'); SA.receive(wire.b.pop(), 'peerB');
  assert.equal(CA.standings().find(r => r.id === 'SCOPE').rule, 'friends', 'a friend\'s school has no AI');
  // A stands in the library ring; B sees A there (from A's poses) and pushes nothing itself
  let capA = null, capB = null;
  for (let k = 0; k < 400 && !(capA && capB); k++) {
    clock += 50;
    for (const e of CA.tick(0.05, { now: clock, humans: [{ team: 'SCHEME', x: 1, z: 1 }] })) if (e.point.id === 'library') capA ??= e;
    for (const e of CB.tick(0.05, { now: clock, humans: [{ team: 'SCOPE', x: 400, z: 300 }, { team: 'SCHEME', x: 1, z: 1 }] })) if (e.point.id === 'library') capB ??= e;
  }
  assert.ok(capA?.mine, 'A captured it while standing in the ring');
  assert.equal(CA.getState().points.library.owner, 'SCHEME');
  SA.tick(clock); const msg = wire.a.pop(); assert.ok(msg, 'a capture is broadcast at once');
  SB.receive(msg, 'peerA');
  assert.equal(CB.getState().points.library.owner, 'SCHEME', 'B shows A\'s capture');
  const stale = JSON.parse(JSON.stringify(msg)); stale.points.library = { owner: 'SCOPE', cap: null, prog: 0, t: 5, by: 'pA' };
  SB.receive(stale, 'peerA'); assert.equal(CB.getState().points.library.owner, 'SCHEME', 'stale write loses');
  assert.equal(SB.receive({ v: 1, pid: 'pB', points: {} }, 'tab2').from, 'pB~tab2', 'a second tab of the same browser still merges');
  assert.equal(SB.receive({ v: 99 }, 'x'), false); assert.ok(SB.stats.rejected >= 1);
  const sent = wire.a.length; SA.receive(wire.b.pop() || CB.getState(), 'peerB'); SA.tick(clock + 1);
  assert.equal(wire.a.length, sent, 'a merge is not re-broadcast'); SA.tick(clock + 600); assert.equal(wire.a.length, sent + 1, '~2 Hz while on');
  SA.dispose(); SB.dispose();
});

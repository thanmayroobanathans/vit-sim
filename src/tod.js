// tod.js: time of day. A keyframe table by clock hour (sky, fog, light) and the sun's real position over Vellore.
// Pure: no three.js, so node --test can check it. look.js turns a sample into shader uniforms.

export const LAT = 12.9719;  // campus latitude, degrees north
export const DAY = 75;       // day of year for the sun's path (mid-March: the dry season)
export const PRESETS = { noon: 12, golden: 17.3, dusk: 18.45, night: 21.5 };

// Colours are sRGB hex; tints and multipliers are linear factors. Night is deep blue carried by warm windows.
const KEYS = [
  { h: 0,     skyTop: '#0b1430', skyMid: '#142047', horizon: '#1f2c57', horizonSun: '#29366a', sun: '#9fb4e0', sunTint: [0.20, 0.24, 0.38], shadeMul: [0.10, 0.12, 0.22], bounce: [0.01, 0.01, 0.02], fog: 0.00028, night: 1 },
  { h: 5.3,   skyTop: '#0b1430', skyMid: '#142047', horizon: '#1f2c57', horizonSun: '#29366a', sun: '#9fb4e0', sunTint: [0.20, 0.24, 0.38], shadeMul: [0.10, 0.12, 0.22], bounce: [0.01, 0.01, 0.02], fog: 0.00028, night: 1 },
  { h: 6.1,   skyTop: '#2f4a80', skyMid: '#7e8db5', horizon: '#e9a27c', horizonSun: '#ffc58a', sun: '#ffb070', sunTint: [0.95, 0.70, 0.50], shadeMul: [0.40, 0.42, 0.58], bounce: [0.08, 0.05, 0.03], fog: 0.00035, night: 0.35 },
  { h: 8,     skyTop: '#4a8cd0', skyMid: '#8dbbe4', horizon: '#e6dcc6', horizonSun: '#f6ead0', sun: '#fff0d0', sunTint: [1.00, 0.95, 0.86], shadeMul: [0.46, 0.52, 0.66], bounce: [0.10, 0.07, 0.04], fog: 0.00025, night: 0 },
  { h: 12,    skyTop: '#3f86d1', skyMid: '#7fb2e0', horizon: '#e9dcc0', horizonSun: '#f6ecd4', sun: '#fff1d6', sunTint: [1.00, 0.97, 0.90], shadeMul: [0.45, 0.52, 0.66], bounce: [0.11, 0.08, 0.05], fog: 0.00022, night: 0 },
  { h: 15.5,  skyTop: '#4386cc', skyMid: '#86b4de', horizon: '#ead8b6', horizonSun: '#f7e3be', sun: '#ffe7c2', sunTint: [1.00, 0.93, 0.82], shadeMul: [0.46, 0.51, 0.64], bounce: [0.12, 0.08, 0.05], fog: 0.00024, night: 0 },
  { h: 17.3,  skyTop: '#6c8bbf', skyMid: '#a9b5cc', horizon: '#f4b26a', horizonSun: '#ffc979', sun: '#ffb35c', sunTint: [1.00, 0.78, 0.52], shadeMul: [0.52, 0.46, 0.56], bounce: [0.14, 0.08, 0.04], fog: 0.00020, night: 0 },
  { h: 18.1,  skyTop: '#4a5e96', skyMid: '#a88aa0', horizon: '#f08a55', horizonSun: '#ff9f55', sun: '#ff8a48', sunTint: [0.90, 0.58, 0.40], shadeMul: [0.42, 0.36, 0.50], bounce: [0.10, 0.05, 0.03], fog: 0.00024, night: 0.25 },
  { h: 18.6,  skyTop: '#2e3a6b', skyMid: '#6a5a86', horizon: '#e57e5c', horizonSun: '#f09060', sun: '#e07050', sunTint: [0.55, 0.40, 0.42], shadeMul: [0.28, 0.26, 0.40], bounce: [0.05, 0.03, 0.03], fog: 0.00024, night: 0.7 },
  { h: 19.3,  skyTop: '#121c45', skyMid: '#26306a', horizon: '#4a4a80', horizonSun: '#5c4c7c', sun: '#9fb4e0', sunTint: [0.24, 0.27, 0.42], shadeMul: [0.12, 0.14, 0.26], bounce: [0.02, 0.02, 0.03], fog: 0.00028, night: 1 },
  { h: 24,    skyTop: '#0b1430', skyMid: '#142047', horizon: '#1f2c57', horizonSun: '#29366a', sun: '#9fb4e0', sunTint: [0.20, 0.24, 0.38], shadeMul: [0.10, 0.12, 0.22], bounce: [0.01, 0.01, 0.02], fog: 0.00028, night: 1 },
];

const hex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// Interpolated table at an hour (wraps at 24). Colour fields come back as sRGB triples 0..1.
export function sample(hour) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (KEYS[i + 1].h < h) i++;
  const a = KEYS[i], b = KEYS[i + 1], t = (h - a.h) / (b.h - a.h);
  const out = { hour: h };
  for (const k of Object.keys(a)) {
    if (k === 'h') continue;
    const va = typeof a[k] === 'string' ? hex(a[k]) : a[k], vb = typeof b[k] === 'string' ? hex(b[k]) : b[k];
    out[k] = Array.isArray(va) ? mix(va, vb, t) : va + (vb - va) * t;
  }
  return out;
}

// The sun's direction in world axes (+x east, +y up, +z south) for a local solar hour. Ignores the equation of time
// (minutes) and refraction: plenty for shadows that fall the real way.
export function sunVector(hour, lat = LAT, day = DAY) {
  const r = Math.PI / 180, decl = 23.44 * Math.sin(2 * Math.PI * (284 + day) / 365) * r, H = 15 * (hour - 12) * r, L = lat * r;
  const east = -Math.cos(decl) * Math.sin(H);
  const north = Math.sin(decl) * Math.cos(L) - Math.cos(decl) * Math.sin(L) * Math.cos(H);
  const up = Math.sin(decl) * Math.sin(L) + Math.cos(decl) * Math.cos(L) * Math.cos(H);
  return [east, up, -north];
}

// The direction the two-tone light comes from: the sun by day, blending to a high moon as the sun sets, so walls
// never light from below the horizon.
const MOON = (() => { const v = [0.35, 0.85, 0.4], l = Math.hypot(...v); return v.map(c => c / l); })();
export function lightVector(hour) {
  const s = sunVector(hour), t = Math.min(1, Math.max(0, (s[1] + 0.05) / 0.15)); // 0 below -3 deg, 1 above ~6 deg
  const k = t * t * (3 - 2 * t), v = mix(MOON, s, k), l = Math.hypot(...v);
  return v.map(c => c / l);
}

// Parse ?time=: a preset name or an hour (e.g. 7.5).
export function parseTime(s) {
  if (!s) return null;
  if (s in PRESETS) return PRESETS[s];
  const h = parseFloat(s);
  return Number.isFinite(h) && h >= 0 && h < 24 ? h : null;
}

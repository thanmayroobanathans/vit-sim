// quality.js: graphics presets and the Auto controller. Pure: no three.js.
//
// Low is the phone preset (no antialias, 1x pixels, short draw distances, no sun shadows); High is tablets and laptops. Auto picks
// one at boot from the device, then steers the render scale from measured frame times. Antialias is fixed when the
// WebGL context is created, so changing the preset in Settings reloads the page.

export const PRESETS = {
  // Low: phones. Sun shadows only in a small 80 m box around the view (1024 map): grounds the player, crowds and
  // nearby walls for a modest cost; everything farther is unshadowed.
  low:  { aa: false, maxDpr: 1.25, maxPx: 1.0e6, treeFar: 700,  targetMs: 1000 / 30, shadowMap: 1024, shadowSize: 80 },
  high: { aa: true,  maxDpr: 2,    maxPx: 3.7e6, treeFar: 1600, targetMs: 1000 / 60, shadowMap: 2048, shadowSize: 180 },
  // Ultra: desktop graphics cards. Bigger, sharper sun shadows, ground-truth ambient occlusion, 4K-class pixels.
  ultra: { aa: true, maxDpr: 2,    maxPx: 8.3e6, treeFar: 2400, targetMs: 1000 / 60, shadowMap: 4096, shadowSize: 300, ao: true },
};

// A GPU's unmasked renderer string -> 'desktop' (a discrete or Apple-silicon GPU), 'mobile' (a flagship phone or tablet
// GPU), or '' (integrated, older or unknown). Only steers Auto; Settings can always pick any preset.
export function gpuClass(str = '') {
  const s = String(str);
  if (/NVIDIA|GeForce|Quadro|RTX|Radeon (RX|Pro)|AMD Radeon(?!(\(TM\))? ?(Graphics|Vega \d))|Arc\(TM\)|Intel\(R\) Arc|Apple M\d/i.test(s)) return 'desktop';
  if (/Adreno \(TM\) (6[5-9]\d|7\d\d|8\d\d)|Immortalis|Mali-G(7[1-9]|71[05]|72[05]|9\d\d)|Xclipse|Apple GPU/i.test(s)) return 'mobile';
  return '';
}

// 'low' | 'high' | 'ultra' | 'auto' -> the preset to boot with. Auto: touch-first devices start on Low (High on a
// flagship GPU); computers on High (Ultra with a discrete graphics card). gpu: gpuClass() of this device.
export function bootPreset(choice, touch, gpu = '') {
  if (choice in PRESETS) return choice;
  if (touch) return gpu ? 'high' : 'low';
  return gpu === 'desktop' ? 'ultra' : 'high';
}

// Pixel ratio for a CSS size: capped by the preset's dpr and total pixels, times the Auto render scale.
export function pixelRatio(w, h, dpr, preset, scale = 1) {
  const p = PRESETS[preset], r = Math.min(dpr, p.maxDpr), cap = Math.sqrt(p.maxPx / Math.max(1, w * h));
  return Math.max(0.35, Math.min(r, cap) * scale);
}

// One Auto step from the average frame time of the last window: shrink fast when slow, grow slowly when there is
// headroom, never outside 0.5..1.
export function autoScale(scale, avgMs, targetMs) {
  if (avgMs > targetMs * 1.15) return Math.max(0.5, +(scale - 0.1).toFixed(2));
  if (avgMs < targetMs * 0.7) return Math.min(1, +(scale + 0.05).toFixed(2));
  return scale;
}

// Last resort for weak phones: once the render scale has hit its floor and frames are still slow for `need`
// windows in a row, the sun shadows switch off (Auto only). Returns the new strike count; >= need means off.
export function shadowStrikes(strikes, scale, avgMs, targetMs, need = 2) {
  return scale <= 0.5 && avgMs > targetMs * 1.15 ? strikes + 1 : 0;
}

// tree detail tier for a cell whose nearest edge is d metres away: 0 near, 1 mid, 2 far (a lone crown)
export const lodTier = (d, near = 120, mid = 450) => d < near ? 0 : d < mid ? 1 : 2;

// The sun shadow box: centred on `center` but snapped to whole shadow texels in the light's own frame, so the map
// never crawls as the player walks (a moving map makes every shadow edge shimmer). Returns light-space basis
// vectors and the snapped centre in world space. sun: unit vector toward the light. Pure arrays.
export function shadowFrame(sun, center, size, mapSize) {
  const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const f = norm(sun.map(x => -x)), up0 = Math.abs(f[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const r = norm(cross(f, up0)), u = cross(r, f), texel = size / mapSize;
  const sx = Math.round(dot(center, r) / texel) * texel, sy = Math.round(dot(center, u) / texel) * texel, sz = dot(center, f);
  const c = [0, 1, 2].map(i => r[i] * sx + u[i] * sy + f[i] * sz);
  return { right: r, up: u, forward: f, center: c, texel };
}

// quality.js: graphics presets and the Auto controller. Pure: no three.js.
//
// Low is the phone preset (no antialias, 1x pixels, short draw distances); High is tablets and laptops. Auto picks
// one at boot from the device, then steers the render scale from measured frame times. Antialias is fixed when the
// WebGL context is created, so changing the preset in Settings reloads the page.

export const PRESETS = {
  low:  { aa: false, maxDpr: 1.25, maxPx: 1.0e6, treeFar: 700,  targetMs: 1000 / 30 },
  high: { aa: true,  maxDpr: 2,    maxPx: 3.7e6, treeFar: 1600, targetMs: 1000 / 60 },
};

// 'low' | 'high' | 'auto' -> the preset to boot with. Touch-first devices start on Low.
export function bootPreset(choice, touch) {
  if (choice === 'low' || choice === 'high') return choice;
  return touch ? 'low' : 'high';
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

// tree detail tier for a cell whose nearest edge is d metres away: 0 near, 1 mid, 2 far (a lone crown)
export const lodTier = (d, near = 120, mid = 450) => d < near ? 0 : d < mid ? 1 : 2;

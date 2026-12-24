// sfx.js: the few sounds the game makes, synthesised with Web Audio (no files, nothing to license).
// The context starts on the first click or tap (browsers block audio before a user gesture); Settings can mute.
let ctx = null, master = null, muted = false;

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC(); master = ctx.createGain(); master.gain.value = muted ? 0 : 0.6; master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export function setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.6; }

function tone(f, at, dur, { type = 'sine', gain = 0.3, attack = 0.005, partials = [[1, 1]] } = {}) {
  for (const [k, g] of partials) {
    const o = ctx.createOscillator(), v = ctx.createGain();
    o.type = type; o.frequency.value = f * k;
    v.gain.setValueAtTime(0, at); v.gain.linearRampToValueAtTime(gain * g, at + attack); v.gain.exponentialRampToValueAtTime(1e-4, at + dur);
    o.connect(v).connect(master); o.start(at); o.stop(at + dur + 0.05);
  }
}

// a rising two-note chime: you made it to a class
export function chime() {
  if (!ctx || muted) return; const t = ctx.currentTime;
  tone(880, t, 0.5, { gain: 0.18, partials: [[1, 1], [2, 0.3]] }); tone(1318.5, t + 0.09, 0.7, { gain: 0.18, partials: [[1, 1], [2, 0.3]] });
}
// the start: three short beeps and a long one
export function countdown() {
  if (!ctx || muted) return; const t = ctx.currentTime;
  for (let k = 0; k < 3; k++) tone(660, t + k * 0.35, 0.12, { type: 'square', gain: 0.05 });
  tone(1320, t + 1.05, 0.35, { type: 'square', gain: 0.06 });
}
// ten seconds left: a soft double tick
export function warn() {
  if (!ctx || muted) return; const t = ctx.currentTime;
  tone(1500, t, 0.06, { type: 'triangle', gain: 0.12 }); tone(1500, t + 0.14, 0.06, { type: 'triangle', gain: 0.12 });
}
// the electric school bell: a metal gong struck ~24 times a second
export function bell(seconds = 1.4) {
  if (!ctx || muted) return; const t = ctx.currentTime;
  for (let k = 0; k < seconds * 24; k++) tone(1050, t + k / 24, 0.09, { gain: 0.07, attack: 0.002, partials: [[1, 1], [2.76, 0.5], [5.4, 0.25]] });
}
// a win: a quick bright arpeggio
export function fanfare() {
  if (!ctx || muted) return; const t = ctx.currentTime;
  [523.3, 659.3, 784, 1046.5].forEach((f, k) => tone(f, t + k * 0.08, 0.6, { type: 'triangle', gain: 0.12 }));
}

// touch.js: phone and tablet controls that emit the same intents as the keyboard and mouse.
//
// Left half: a floating stick appears where the thumb lands; deflection sets pace, pushing past the rim runs.
// Right half: drag to look. Buttons: jump, bike (on/off), map. Pointer Events with capture; every way a touch can end (up, cancel,
// lost capture, blur, hidden tab) releases the control, so nothing sticks down.

export const STICK_R = 52; // CSS px: full deflection

// Stick vector from the thumb's offset (screen px, +y down): x right, y forward, both -1..1, and run past the rim.
export function stick(dx, dy, R = STICK_R) {
  const d = Math.hypot(dx, dy);
  if (d < R * 0.12) return { x: 0, y: 0, run: false };       // dead zone
  const m = Math.min(1, d / R);
  return { x: (dx / d) * m, y: (-dy / d) * m, run: d > R * 1.35 };
}

// intent: { x, y, run, lookX, lookY, jump, bike } read and partly consumed by the player each frame.
export function installTouch(root, intent, { onMap }) {
  root.innerHTML = `
    <div class="t-zone t-left"></div><div class="t-zone t-right"></div>
    <div class="t-stick" hidden><div class="t-knob"></div></div>
    <button class="t-btn t-jump" aria-label="Jump"><svg viewBox="0 0 24 24"><path d="M12 4l7 8h-4v8H9v-8H5z"/></svg></button>
    <button class="t-btn t-bike" aria-label="Bike on or off" aria-pressed="false"><svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="M5.5 16l4-7h6l3 7M9.5 9L12 16l3.5-7M8 6.5h3M15.5 9l-1-3h2.5"/></g></svg></button>
    <button class="t-btn t-map" aria-label="Map"><svg viewBox="0 0 24 24"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z M9 4v14 M15 6v14" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>`;
  const left = root.querySelector('.t-left'), right = root.querySelector('.t-right');
  const ring = root.querySelector('.t-stick'), knob = root.querySelector('.t-knob');
  let moveId = null, ox = 0, oy = 0, lookId = null, lx = 0, ly = 0;

  const endMove = () => { moveId = null; intent.x = intent.y = 0; intent.run = false; ring.hidden = true; };
  const endLook = () => { lookId = null; };
  left.addEventListener('pointerdown', e => {
    if (moveId !== null) return;
    moveId = e.pointerId; ox = e.clientX; oy = e.clientY; left.setPointerCapture(e.pointerId);
    ring.hidden = false; ring.style.transform = `translate(${ox}px, ${oy}px)`; knob.style.transform = '';
  });
  left.addEventListener('pointermove', e => {
    if (e.pointerId !== moveId) return;
    const dx = e.clientX - ox, dy = e.clientY - oy, s = stick(dx, dy), d = Math.hypot(dx, dy), k = d > STICK_R ? STICK_R / d : 1;
    Object.assign(intent, { x: s.x, y: s.y, run: s.run });
    knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    ring.classList.toggle('run', s.run);
  });
  right.addEventListener('pointerdown', e => {
    if (lookId !== null) return;
    lookId = e.pointerId; lx = e.clientX; ly = e.clientY; right.setPointerCapture(e.pointerId);
  });
  right.addEventListener('pointermove', e => {
    if (e.pointerId !== lookId) return;
    intent.lookX += e.clientX - lx; intent.lookY += e.clientY - ly; lx = e.clientX; ly = e.clientY;
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    left.addEventListener(t, e => { if (e.pointerId === moveId) endMove(); });
    right.addEventListener(t, e => { if (e.pointerId === lookId) endLook(); });
  }
  addEventListener('blur', () => { endMove(); endLook(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { endMove(); endLook(); } });
  root.querySelector('.t-jump').addEventListener('pointerdown', e => { e.preventDefault(); intent.jump = true; });
  root.querySelector('.t-map').addEventListener('click', () => onMap());
  root.querySelector('.t-bike').addEventListener('pointerdown', e => { e.preventDefault(); intent.bike = true; });
}

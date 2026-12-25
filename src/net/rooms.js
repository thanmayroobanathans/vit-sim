// net/rooms.js: room codes, share links and display names for "Play with friends". Pure: no DOM, runs in node tests.
//
//   roomCode(rand?)        -> 'KXRMTW': 6 letters from an alphabet without look-alikes (no I, L, O)
//   parseCode(text)        -> the code in a pasted code or link ('kxr-mtw', '...?room=KXRMTW'), or null
//   shareLink(href, code)  -> the page's address with ?room=CODE (other parameters except play/debug kept)
//   defaultName(rand?)     -> 'Student' + 3 digits;  cleanName(text) -> a short printable name, or ''
//   topic(code)            -> the relay topic a room uses (apps and the website meet in the same place)

export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LEN = 6;
export const NAME_MAX = 18;
export const APP_ID = 'vit-vellore-simulator/rooms-v1';

export function roomCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(rand() * ALPHABET.length))];
  return s;
}

const CODE_RE = new RegExp(`^[${ALPHABET}]{${CODE_LEN}}$`);
export const isCode = s => typeof s === 'string' && CODE_RE.test(s);

export function parseCode(text) {
  if (typeof text !== 'string' || text.length > 400) return null;
  const m = text.match(/[?&#]room=([A-Za-z-]{6,12})/); // a pasted share link
  const raw = (m ? m[1] : text).toUpperCase().replace(/[\s-]/g, '');
  return isCode(raw) ? raw : null;
}

export function shareLink(href, code) {
  const u = new URL(href);
  for (const k of ['play', 'debug', 'room', 'at', 'q', 'time', 'dash']) u.searchParams.delete(k);
  u.searchParams.set('room', code); u.hash = '';
  return u.toString();
}

export const defaultName = (rand = Math.random) => `Student${String(Math.floor(rand() * 1000)).padStart(3, '0')}`;

// Letters, digits, spaces and common punctuation in any script; control, format (bidi overrides) and markup
// characters go, runs of spaces collapse, and it is cut to NAME_MAX characters (by code point, not UTF-16 unit).
export function cleanName(text) {
  if (typeof text !== 'string') return '';
  const s = text.slice(0, 200).replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}<>`\\]/gu, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, NAME_MAX).join('').trim();
}

export const topic = code => `room-${code}`;

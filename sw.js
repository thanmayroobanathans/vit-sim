// sw.js: offline play and instant repeat visits, for the website and the installed app (PWA).
// The deploy (tools/build_site.mjs) writes the build id into VERSION, so each release gets its own cache and the
// old one is dropped. Pages: network first (a new release shows at once). The game bundle has a hash in its name,
// so it can be served from cache forever. Everything else (map data, textures, icons): cache first, refreshed in
// the background. Only GET requests to this site; never other hosts.
const VERSION = 'dev';
const CACHE = `vit-sim-${VERSION}`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('vit-sim-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(req.mode === 'navigate' ? networkFirst(req) : staleWhileRevalidate(e, req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req)) || (await cache.match('./')) || Response.error();
  }
}

async function staleWhileRevalidate(e, req) {
  const cache = await caches.open(CACHE), hit = await cache.match(req);
  const update = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; });
  if (hit) { e.waitUntil(update.catch(() => {})); return hit; }
  return update;
}

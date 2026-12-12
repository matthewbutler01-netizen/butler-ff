// Offline support. Every page load and data request goes to the network first (bypassing the browser
// cache), so new projections appear as soon as they are published; the saved copy is used only offline.
const CACHE = 'butler-ff-__BUILD__';
const SHELL = ['./', './index.html', './data.json', './history.json', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', e => {
  // one missing file (history.json early in a season) must not block the install
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(u => c.add(new Request(u, {cache: 'reload'}))))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Sleeper, fonts: straight to network
  const fresh = e.request.mode === 'navigate'
    ? fetch(url.href, {cache: 'no-store', credentials: 'same-origin'})
    : fetch(e.request.url, {cache: 'no-store'});
  const key = e.request.mode === 'navigate' ? './index.html' : e.request;
  // saved copies are labelled so the app can say it is showing older projections
  const label = r => { if (!r) return r; const h = new Headers(r.headers); h.set('X-Fumble-Saved', '1'); return new Response(r.body, {status: r.status, statusText: r.statusText, headers: h}); };
  const saved = () => caches.match(key, {ignoreSearch: true}).then(r => r ? label(r) : caches.match('./index.html'));
  e.respondWith(fresh.then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); return r; }
    // a server error (5xx) falls back to the saved copy when there is one; 404s pass through
    return r.status >= 500 ? saved().then(c => c || r) : r;
  }).catch(saved));
});

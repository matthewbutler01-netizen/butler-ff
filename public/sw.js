// Offline support. Every page load and data request goes to the network first (bypassing the browser
// cache), so new projections appear as soon as they are published; the saved copy is used only offline.
const CACHE = 'butler-ff-__BUILD__';
const SHELL = ['./', './index.html', './data.json', './history.json', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './fonts/big-shoulders-display-latin-600-normal.woff2', './fonts/big-shoulders-display-latin-800-normal.woff2', './fonts/public-sans-latin-400-normal.woff2', './fonts/public-sans-latin-500-normal.woff2', './fonts/public-sans-latin-600-normal.woff2', './fonts/public-sans-latin-700-normal.woff2', './fonts/ibm-plex-mono-latin-400-normal.woff2', './fonts/ibm-plex-mono-latin-500-normal.woff2'];
self.addEventListener('install', e => {
  // one missing file (history.json early in a season) must not block the install
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(u => c.add(new Request(u, {cache: 'no-cache'}))))));  // no-cache: reuse what the page just downloaded when it hasn't changed
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// If the app moves to a new web address, the old one answers every page load with a redirect. Follow it, and retire
// this copy: stop its phone alerts (the copy at the new address has its own) and remove it with its saved files.
// Inside this app's folder nothing else redirects, so a redirected page load means the app has moved.
async function retire(){
  try { const s = await self.registration.pushManager.getSubscription(); if (s) await s.unsubscribe(); } catch (_) {}
  try { await Promise.all((await caches.keys()).map(k => caches.delete(k))); } catch (_) {}
  try { await self.registration.unregister(); } catch (_) {}
}
const moved = () => fetch(self.registration.scope, {redirect: 'manual', cache: 'no-store'}).then(r => r.type === 'opaqueredirect').catch(() => false);
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Sleeper, fonts: straight to network
  // fonts never change: serve the saved copy
  if (url.pathname.includes('/fonts/')) { e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(n => { if (n.ok) { const c = n.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return n; }))); return; }
  // ask the server whether it changed (a small 304 when it hasn't) instead of downloading it again every time
  const fresh = e.request.mode === 'navigate'
    ? fetch(url.href, {cache: 'no-cache', credentials: 'same-origin', redirect: 'manual'})
    : fetch(e.request.url, {cache: 'no-cache'});
  const key = e.request.mode === 'navigate' ? './index.html' : e.request;
  // saved copies are labelled so the app can say it is showing older projections
  const label = r => { if (!r) return r; const h = new Headers(r.headers); h.set('X-Fumble-Saved', '1'); return new Response(r.body, {status: r.status, statusText: r.statusText, headers: h}); };
  const saved = () => caches.match(key, {ignoreSearch: true}).then(r => r ? label(r) : caches.match('./index.html'));
  e.respondWith(fresh.then(r => {
    if (r.type === 'opaqueredirect') { e.waitUntil(retire()); return r; }   // moved: the browser follows the redirect
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); return r; }
    // a server error (5xx) falls back to the saved copy when there is one; 404s pass through
    return r.status >= 500 ? saved().then(c => c || r) : r;
  }).catch(saved));
});

// Phone alerts: show what the push service sends, and open the app on the right page when tapped.
self.addEventListener('push', e => {
  let m = {}; try { m = e.data ? e.data.json() : {}; } catch (_) { m = {body: e.data ? e.data.text() : ''}; }
  e.waitUntil(self.registration.showNotification(m.title || 'Fourth & Flex', {
    body: m.body || '', tag: m.tag || 'fumble', renotify: true, icon: './icons/icon-192.png', badge: './icons/badge-96.png',
    data: {url: m.url || './#week'}, requireInteraction: !!m.urgent}).then(() => moved()).then(gone => gone && retire()));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './#week', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(list => {
    const w = list.find(c => c.url.startsWith(self.registration.scope));
    if (w) { w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});

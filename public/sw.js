// Kratos Gym service worker — makes the app open offline.
// __BUILD__ is replaced with the commit SHA by the deploy workflow, so every deploy gets a fresh cache.
const CACHE = 'kratos-__BUILD__';
const SDK = 'https://www.gstatic.com/firebasejs/13.5.0/';
const FILES = ['./', './index.html', './app.js', './appcheck.js', './backup.js', './billing.js', './fields.js', './scan.js', './peek.js', './visits.js', './goals.js', './boot.js', './config.js', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './logo.svg', './logo-small.svg', './durlin.svg', './qr.js', './push.js', './fonts/barlow-condensed-700.woff2'];
const SDK_FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js', 'firebase-app-check.js'].map(f => SDK + f);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all([
    c.addAll(FILES),
    ...SDK_FILES.map(u => c.add(u).catch(() => {}))
  ])));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// The morning summary (tools/notify.mjs). One at a time: a new one replaces yesterday's.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json().data || {}; } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title || 'Kratos Gym', {
    body: d.body || 'Open the app to see who is due.', icon: './icon-192.png', tag: 'summary', renotify: true }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(x => !/\/(join|checkin)\.html/.test(x.url));
    return c ? c.focus().then(w => (w || c).postMessage({ open: 'collect' })) : self.clients.openWindow('./');
  }));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    if (url.pathname.startsWith('/__/')) return;           // Firebase Hosting reserved URLs (sign-in handler)
    if (/\/join\.(html|js)$/.test(url.pathname)) return;   // public join page: always from the network, never cached
    // App files: network-first so updates arrive; cache fallback when offline.
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok && !res.redirected && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true })
        .then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : null))
        .then(r => r || Response.error()))
    );
    return;
  }

  if (url.href.startsWith(SDK)) {
    // Firebase SDK files are versioned and never change: cache-first.
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
  }
  // Everything else (Firestore, Google sign-in APIs) goes straight to the network.
});

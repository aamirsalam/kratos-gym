// Kratos Gym service worker — makes the app open offline.
// __BUILD__ is replaced with the commit SHA by the deploy workflow, so every deploy gets a fresh cache.
const CACHE = 'kratos-__BUILD__';
const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const FILES = ['./', './index.html', './app.js', './backup.js', './billing.js', './boot.js', './config.js', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './logo.svg', './qr.js'];
const SDK_FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(f => SDK + f);
// Files that may not exist yet (the Durlin mark); cached when present, never blocking install.
const OPTIONAL = ['./durlin.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all([
    c.addAll(FILES),
    ...[...SDK_FILES, ...OPTIONAL].map(u => c.add(u).catch(() => {}))
  ])));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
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

// Offline shell for SIRE 2.0.
//
// Network-first with a cache fallback, as the Library does: an online launch
// gets current code, a launch with no signal falls back to the cache. PDF.js
// is precached so a Question Library PDF can be read with no connection.

const VERSION = 'v1';
const CACHE = `sire-shell-${VERSION}`;

const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'fonts/oswald-latin.woff2',
  'js/app.js',
  'js/db.js',
  'js/ui.js',
  'js/parse.js',
  'js/pdfread.js',
  '../vendor/polyfills.mjs',
  '../vendor/pdf.min.mjs',
  '../vendor/pdf.worker.min.mjs',
  '../vendor/pdf.worker.wrapper.mjs',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-512-maskable.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) =>
        cache.add(new Request(url, { cache: 'reload' }))
          .catch((err) => console.warn('Could not precache', url, err))
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Only SIRE's own old caches: AVA and the Library share this origin.
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith('sire-shell-') && k !== CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const copy = fresh.clone();
      caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
    }
    return fresh;
  } catch {
    const hit = await caches.match(request);
    if (hit) return hit;
    if (request.mode === 'navigate') {
      return (await caches.match('index.html')) || (await caches.match('./'));
    }
    throw new Error('offline and not cached');
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Only this app and the PDF reader it borrows; the others answer for themselves.
  if (!url.pathname.includes('/sire/') && !url.pathname.includes('/vendor/pdf') && !url.pathname.includes('/vendor/polyfills')) return;
  event.respondWith(networkFirst(req));
});

// Offline support: the app's own files are cached so it opens without a
// connection (e.g. in a gym basement). Network first, so a new version is
// picked up as soon as it's online; the cache is the fallback when the network
// fails or is too slow (weak gym wifi can leave a request hanging for a minute).
// Workout data is not here: it lives in IndexedDB.
const CACHE = 'exercise-tracker-v3';
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './js/app.js', './js/store.js', './js/log.js', './js/history.js', './js/progress.js', './js/rpe.js',
  './js/library.js', './js/data.js', './js/welcome.js',
  './js/ui.js', './js/model.js', './js/parser.js', './js/csv.js',
  './js/analysis.js', './js/charts.js', './js/db.js', './js/demo.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];
// How long to wait for the network before answering from the cache. The request
// keeps going in the background and still updates the cache for next time.
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  const network = fetch(req);
  // Store a fresh copy, also when the page was already answered from the cache.
  // (Registered first, so the copy is made before the page reads the body.)
  event.waitUntil(network
    .then((res) => {
      if (!res.ok) return undefined;
      const copy = res.clone();
      return caches.open(CACHE).then((c) => c.put(req, copy));
    })
    .catch(() => { /* offline: nothing to store */ }));

  // A page load falls back to the app shell; other files only to their own copy.
  const cached = () => caches.match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));

  event.respondWith(new Promise((resolve) => {
    let done = false;
    const answer = (res) => { if (!done && res) { done = true; resolve(res); } };
    // Slow network: answer from the cache if there is a copy, else keep waiting.
    const timer = setTimeout(() => cached().then(answer), NETWORK_TIMEOUT_MS);
    network.then(
      (res) => { clearTimeout(timer); answer(res); },
      () => { clearTimeout(timer); cached().then((hit) => answer(hit || Response.error())); },
    );
  }));
});

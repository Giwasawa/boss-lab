// Offline use after the first visit.
//
// Caches the page's own files and nothing else. A visitor's run data never passes
// through here: it is read in the page and is not a request. Requests go to the
// network first so a new version shows up straight away, and fall back to the cache
// when there is no connection.

const CACHE = 'boss-lab-site-v4';
const FILES = [
  './',
  'index.html',
  'css/site.css',
  'js/app.js',
  'js/core/util.js',
  'js/core/odds.js',
  'js/core/scoreboard.js',
  'js/core/history.js',
  'js/core/load.js',
  'js/ui/dom.js',
  'js/ui/charts.js',
  'js/bosses/doom-of-mokhaiotl/import.js',
  'js/bosses/doom-of-mokhaiotl/tables.js',
  'data/doom-of-mokhaiotl.json',
  'sample/doom-of-mokhaiotl.txt',
  'fonts/NoobSans-Regular.ttf',
  'fonts/NoobSans-Bold.ttf',
  'img/logo.png',
  'img/logo-16.png',
  'img/cloth.png',
  'img/eye.png',
  'img/treads.png',
  'img/pet.png',
  'img/coins.png',
  'img/doom.png',
  'img/skull.png',
  'img/stopwatch.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || Response.error())));
});
